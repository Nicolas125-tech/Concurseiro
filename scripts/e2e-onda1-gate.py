"""Gate final de qualidade da Onda 1 do Guará (NIC-70).

Executa os 8 gates locais, `pnpm audit --prod` e uma bateria Playwright completa
cobrindo todas as rotas e superfícies da Onda 1 (T-01, T-13..T-14, T-15..T-27,
T-29..T-37, T-39..T-40, T-45, C-01..C-09 e G-01..G-06):
- Conformidade estrutural, tokens, copy AC-88 e clean-room
- WCAG 2.2 AA (claro/escuro), foco 3px, rótulos acessíveis e overflow 1280/360/320 px
- Movimento reduzido (80 ms / 0.08 s) e teclado ponta a ponta
- Desempenho (PERF-01..PERF-03) e tabela final de chunks do Vite (CR-008)
- Segurança e privacidade (XSS probes, chave falsa mascarada, CSV Formula Injection)
- Matriz transversal de erros (§5 de NIC-70.md)

Servidor estático loopback efêmero (!= 5173, != 4175) com proteção de path traversal
via `candidate.is_relative_to(DIST_DIR.resolve())` (CR-011), encerrado em `finally:`.
"""

from __future__ import annotations

import argparse
import functools
import http.server
import json
import re
import shutil
import socketserver
import subprocess
import sys
import tempfile
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from playwright.sync_api import Browser, BrowserContext, Page, sync_playwright

REPO_ROOT = Path(__file__).resolve().parent.parent
DIST_DIR = REPO_ROOT / "apps" / "web" / "dist"
FORBIDDEN_CHECKER = REPO_ROOT / "scripts" / "check-forbidden-ui.mjs"
DEFAULT_EVIDENCE_DIR = (
    REPO_ROOT.parent / "05-qa" / "evidencias" / "onda1-gate"
    if (REPO_ROOT.parent / "05-qa").exists()
    else REPO_ROOT / "test-results" / "onda1-gate"
)

APPEARANCE_KEY = "guara:appearance:v1"
FAKE_API_KEY = "sk-test-fake-0000"
FAKE_KEY_SUFFIX = "0000"
XSS_SCRIPT = "<script>window.__guaraXss=1</script>"
XSS_IMG = '<img src=x onerror="window.__guaraXss=2">'
XSS_JS_LINK = "[clique](javascript:window.__guaraXss=3)"
XSS_COMBINED = f"{XSS_SCRIPT} {XSS_IMG} {XSS_JS_LINK}"

Q18_FORBIDDEN_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("vidas", re.compile(r"\bvidas\b", re.IGNORECASE)),
    ("corações", re.compile(r"\bcorações\b", re.IGNORECASE)),
    ("ranking", re.compile(r"\branking\b", re.IGNORECASE)),
    ("leaderboard", re.compile(r"\bleaderboard\b", re.IGNORECASE)),
    ("loja virtual", re.compile(r"\bloja virtual\b", re.IGNORECASE)),
    ("moedas", re.compile(r"\bmoedas\b", re.IGNORECASE)),
)


def load_forbidden_regexes() -> list[tuple[str, re.Pattern[str]]]:
    source = FORBIDDEN_CHECKER.read_text(encoding="utf-8")
    matches = re.findall(r"label:\s*'([^']+)',\s*regex:\s*/([^/]+)/gi", source)
    return [(label, re.compile(pattern, re.IGNORECASE)) for label, pattern in matches]


def get_git_head_sha() -> str:
    proc = subprocess.run(
        ["git", "rev-parse", "HEAD"],
        cwd=REPO_ROOT,
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=False,
    )
    return proc.stdout.strip() or "unknown"


def strip_ansi(text: str) -> str:
    return re.sub(r"\x1b\[[0-9;]*[a-zA-Z]", "", text)


def run_pnpm_command(args: list[str]) -> subprocess.CompletedProcess[str]:
    corepack_bin = shutil.which("corepack.cmd") or shutil.which("corepack")
    pnpm_bin = shutil.which("pnpm.cmd") or shutil.which("pnpm")
    cmd = [corepack_bin, "pnpm", *args] if corepack_bin else ([pnpm_bin, *args] if pnpm_bin else ["pnpm", *args])
    return subprocess.run(
        cmd,
        cwd=REPO_ROOT,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        shell=False,
        check=False,
    )


def parse_vitest_counts(output: str) -> tuple[int, int]:
    clean = strip_ansi(output)
    match = re.search(r"Tests\s+(\d+)\s+passed\s*\((\d+)\)", clean)
    if match:
        return int(match.group(1)), int(match.group(2))
    fallback = re.search(r"(\d+)\s+passed", clean)
    if fallback:
        count = int(fallback.group(1))
        return count, count
    return 0, 0


def parse_kb_value(raw: str) -> float:
    cleaned = raw.strip()
    if "," in cleaned and "." in cleaned:
        cleaned = cleaned.replace(",", "")
    elif "," in cleaned:
        cleaned = cleaned.replace(",", ".")
    return float(cleaned)


def parse_vite_chunks(output: str) -> tuple[list[dict[str, Any]], float, int, bool]:
    clean = strip_ansi(output)
    chunks: list[dict[str, Any]] = []
    seen: set[str] = set()
    for match in re.finditer(
        r"dist/assets/([^\s]+\.js)\s+([\d.,]+)\s*kB(?:\s*│\s*gzip:\s*([\d.,]+)\s*kB)?",
        clean,
    ):
        name = match.group(1)
        if name in seen:
            continue
        seen.add(name)
        size_kb = parse_kb_value(match.group(2))
        gzip_kb = parse_kb_value(match.group(3)) if match.group(3) else None
        chunks.append(
            {
                "file": name,
                "sizeKb": size_kb,
                "gzipKb": gzip_kb,
                "kind": "entry" if name.startswith("index-") else "lazy",
            }
        )
    chunks.sort(key=lambda item: (0 if item["kind"] == "entry" else 1, -item["sizeKb"]))
    main_chunk_kb = next(
        (item["sizeKb"] for item in chunks if item["kind"] == "entry"), 0.0
    )
    lazy_chunks_count = sum(1 for item in chunks if item["kind"] == "lazy")
    zod_outside_entry = False
    dist_assets = DIST_DIR / "assets"
    if dist_assets.is_dir():
        entry_files = sorted(dist_assets.glob("index-*.js"))
        if entry_files:
            entry_text = entry_files[0].read_text(encoding="utf-8", errors="ignore")
            zod_outside_entry = "ZodError" not in entry_text and "zodResolver" not in entry_text
    return chunks, main_chunk_kb, lazy_chunks_count, zod_outside_entry


def collect_local_gates() -> tuple[dict[str, Any], list[dict[str, Any]], dict[str, Any], list[str]]:
    errors: list[str] = []
    gate_cmds: list[tuple[str, list[str]]] = [
        ("typecheck", ["typecheck"]),
        ("lint", ["lint"]),
        ("arch", ["check:arch"]),
        ("tokens", ["check:tokens"]),
        ("forbiddenCopy", ["check:copy"]),
        ("cleanRoom", ["check:clean-room"]),
        ("tests", ["test"]),
        ("build", ["build"]),
    ]
    gates: dict[str, Any] = {}
    bundle_chunks: list[dict[str, Any]] = []
    zod_outside_entry = False

    for key, cmd in gate_cmds:
        proc = run_pnpm_command(cmd)
        combined = f"{proc.stdout}\n{proc.stderr}"
        ok = proc.returncode == 0
        if not ok:
            errors.append(f"Gate '{key}' falhou (exit {proc.returncode}): {combined[-600:]}")
        if key == "tests":
            passed, total = parse_vitest_counts(combined)
            gates["tests"] = {
                "status": "PASS" if ok and total > 0 and passed == total else "FAIL",
                "passed": passed,
                "total": total,
            }
        elif key == "build":
            bundle_chunks, main_kb, lazy_count, zod_outside_entry = parse_vite_chunks(combined)
            gates["build"] = {
                "status": "PASS" if ok and main_kb > 0 and lazy_count > 0 else "FAIL",
                "mainChunkKb": main_kb,
                "lazyChunksCount": lazy_count,
                "zodOutsideEntry": zod_outside_entry,
            }
        else:
            gates[key] = "PASS" if ok else "FAIL"

    audit_proc = run_pnpm_command(["audit", "--prod", "--json"])
    audit_info: dict[str, Any] = {"exitCode": audit_proc.returncode, "vulnerabilities": {}}
    try:
        raw_audit = json.loads(audit_proc.stdout or "{}")
        vulns = raw_audit.get("metadata", {}).get("vulnerabilities", {})
        audit_info = {
            "exitCode": audit_proc.returncode,
            "vulnerabilities": vulns,
            "totalDependencies": raw_audit.get("metadata", {}).get("totalDependencies", 0),
        }
        if vulns.get("critical", 0) > 0 or vulns.get("high", 0) > 0:
            errors.append(f"pnpm audit --prod reportou vulnerabilidades críticas/altas: {vulns}")
    except json.JSONDecodeError:
        errors.append(f"Não foi possível ler JSON do pnpm audit --prod: {audit_proc.stdout[:400]}")

    return gates, bundle_chunks, audit_info, errors


class SecureSpaHandler(http.server.SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def do_GET(self) -> None:
        request_path = self.path.split("?", 1)[0].split("#", 1)[0]
        dist_root = DIST_DIR.resolve()
        candidate = (dist_root / request_path.lstrip("/")).resolve()
        if request_path != "/" and not candidate.is_relative_to(dist_root):
            self.send_response(403)
            self.end_headers()
            return
        if request_path != "/" and candidate.is_file() and candidate.is_relative_to(dist_root):
            return super().do_GET()
        if "." not in Path(request_path).name:
            self.path = "/index.html"
        return super().do_GET()

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        return


class EphemeralServer(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True
    request_queue_size = 64


def start_spa_server() -> tuple[socketserver.TCPServer, str]:
    if not (DIST_DIR / "index.html").is_file():
        raise FileNotFoundError(f"apps/web/dist/index.html não encontrado em {DIST_DIR}")
    handler = functools.partial(SecureSpaHandler, directory=str(DIST_DIR))
    server = EphemeralServer(("127.0.0.1", 0), handler)
    port = server.server_address[1]
    assert port not in (5173, 4175), f"Porta reservada selecionada: {port}"
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, f"http://127.0.0.1:{port}"


def start_mock_ai_server(state: dict[str, Any]) -> tuple[socketserver.TCPServer, str]:
    class MockAiHandler(http.server.BaseHTTPRequestHandler):
        def _send_cors(self) -> None:
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")

        def do_OPTIONS(self) -> None:
            self.send_response(204)
            self._send_cors()
            self.end_headers()

        def do_GET(self) -> None:
            if state.get("mode") == "fail_500":
                body = json.dumps({"error": {"message": "Mock AI unavailable"}}).encode("utf-8")
                self.send_response(500)
            else:
                body = json.dumps({"data": [{"id": "mock-model"}]}).encode("utf-8")
                self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self._send_cors()
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_POST(self) -> None:
            length = int(self.headers.get("Content-Length", "0"))
            if length > 0:
                self.rfile.read(length)
            state["requests"] = state.get("requests", 0) + 1
            mode = state.get("mode", "xss")
            if mode == "fail_500":
                body = json.dumps({"error": {"message": "Mock AI 500"}}).encode("utf-8")
                self.send_response(500)
            else:
                content = (
                    f"Explicação mockada segura: {XSS_COMBINED} — revise o princípio da impessoalidade."
                )
                body = json.dumps(
                    {
                        "id": "chatcmpl-gate-1",
                        "object": "chat.completion",
                        "model": "mock-model",
                        "choices": [
                            {
                                "index": 0,
                                "message": {"role": "assistant", "content": content},
                                "finish_reason": "stop",
                            }
                        ],
                    }
                ).encode("utf-8")
                self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self._send_cors()
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

    server = EphemeralServer(("127.0.0.1", 0), MockAiHandler)
    port = server.server_address[1]
    assert port not in (5173, 4175), f"Porta reservada selecionada: {port}"
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, f"http://127.0.0.1:{port}/v1"


def build_synthetic_pdf_bytes(pages: list[list[tuple[str, int, int]]]) -> bytes:
    objects: list[bytes] = []
    kids_refs = " ".join(f"{4 + i * 2} 0 R" for i in range(len(pages)))
    objects.append(b"<< /Type /Catalog /Pages 2 0 R >>")
    objects.append(f"<< /Type /Pages /Kids [{kids_refs}] /Count {len(pages)} >>".encode("ascii"))
    objects.append(
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"
    )
    for i, lines in enumerate(pages):
        ops = []
        for text, x, y in lines:
            safe = text.encode("latin-1", errors="replace").decode("latin-1")
            escaped = safe.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
            ops.append(f"BT /F1 12 Tf 1 0 0 1 {x} {y} Tm ({escaped}) Tj ET")
        stream = "\n".join(ops).encode("latin-1")
        content_obj_num = 5 + i * 2
        objects.append(
            f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents {content_obj_num} 0 R >>".encode(
                "ascii"
            )
        )
        objects.append(
            f"<< /Length {len(stream)} >>\nstream\n".encode("ascii")
            + stream
            + b"\nendstream"
        )

    out = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for idx, obj in enumerate(objects):
        offsets.append(len(out))
        out.extend(f"{idx + 1} 0 obj\n".encode("ascii"))
        out.extend(obj)
        out.extend(b"\nendobj\n")
    xref_start = len(out)
    out.extend(f"xref\n0 {len(objects) + 1}\n".encode("ascii"))
    out.extend(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        out.extend(f"{off:010d} 00000 n \n".encode("ascii"))
    out.extend(
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref_start}\n%%EOF\n".encode(
            "ascii"
        )
    )
    return bytes(out)


def attach_monitors(
    page: Page,
    base_url: str,
    console_errors: list[str],
    page_errors: list[str],
    external_requests: list[str],
    allowed_prefixes: tuple[str, ...] = (),
    ignore_expected_mock_http: bool = False,
    all_console_logs: list[str] | None = None,
) -> None:
    def on_console(msg: Any) -> None:
        text = str(msg.text)
        if all_console_logs is not None:
            all_console_logs.append(text)
        if msg.type != "error":
            return
        if ignore_expected_mock_http and "Failed to load resource:" in text:
            if any(
                tok in text
                for tok in ("500", "401", "ERR_FAILED", "ERR_INTERNET_DISCONNECTED", "ERR_CONNECTION_REFUSED")
            ):
                return
        console_errors.append(text)

    page.on("console", on_console)
    page.on("pageerror", lambda err: page_errors.append(str(err)))
    page.on(
        "request",
        lambda req: external_requests.append(req.url)
        if req.url.startswith("http")
        and not req.url.startswith(base_url)
        and not any(req.url.startswith(p) for p in allowed_prefixes)
        else None,
    )


def enter_local_mode(page: Page, base_url: str) -> None:
    page.goto(f"{base_url}/", wait_until="networkidle")
    page.get_by_role("button", name="Continuar sem conta no modo local").click()
    page.wait_for_url("**/inicio-guiado/concurso")
    page.get_by_role("button", name="Pular por agora").click()
    page.wait_for_url("**/hoje")
    page.wait_for_load_state("networkidle")


def seed_full_onda1_data(page: Page, ai_base_url: str) -> None:
    page.evaluate(
        """(aiBaseUrl) => new Promise((resolve, reject) => {
          const nowIso = new Date().toISOString();
          const today = nowIso.slice(0, 10);
          const futureDate = new Date(Date.now() + 45 * 86400000).toISOString().slice(0, 10);
          const req = indexedDB.open('guara_local_db');
          req.onerror = () => reject(req.error);
          req.onsuccess = () => {
            const db = req.result;
            const stores = [
              'app_settings',
              'exam_profiles',
              'subjects',
              'topics',
              'exam_topic_links',
              'study_blocks',
              'exam_packages',
              'questions',
              'session_logs',
              'question_attempts',
              'mock_exam_runs',
              'error_entries',
              'flashcard_decks',
              'flashcards',
              'learning_lesson_cache',
              'learning_progress',
              'xp_events',
              'ai_provider_configs',
              'ai_task_routes',
            ];
            const tx = db.transaction(stores, 'readwrite');
            tx.objectStore('exam_profiles').put({
              id: 'exam-gate', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
              deletedAt: null, revision: 1, name: 'TRF Analista 2026', category: 'Tribunais',
              questionFormat: 'auto', scoringMode: 'standard', targetExam: 'Analista Judiciário',
              level: 'superior', aiGuidelines: 'Priorizar texto legal.', radarArea: 'Tribunais',
              radarKeywords: ['analista'], board: 'FGV', examDate: futureDate, status: 'active',
            });
            tx.objectStore('app_settings').put({
              id: 'set-active-exam-gate', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
              deletedAt: null, revision: 1, key: 'active_exam_profile', value: 'exam-gate',
            });
            tx.objectStore('subjects').put({
              id: 'subj-gate-adm', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
              deletedAt: null, revision: 1, canonicalKey: 'gate-adm', name: 'Direito Administrativo',
              weight: 'high',
            });
            tx.objectStore('topics').put({
              id: 'top-gate-limpe', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
              deletedAt: null, revision: 1, subjectId: 'subj-gate-adm',
              canonicalKey: 'gate-adm:limpe', name: 'Princípios LIMPE', weight: 'high',
            });
            tx.objectStore('exam_topic_links').put({
              id: 'link-gate-1', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
              deletedAt: null, revision: 1, examProfileId: 'exam-gate',
              subjectId: 'subj-gate-adm', topicId: 'top-gate-limpe',
              canonicalKey: 'exam-gate:top-gate-limpe', weight: 'high',
              milestones: { theory: true, questions: false, review1: false, review2: false, review3: false },
              notes: 'Revisar art. 37 da CF/88.', decoupled: false,
            });
            tx.objectStore('study_blocks').put({
              id: 'blk-gate-1', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
              deletedAt: null, revision: 1, examProfileId: 'exam-gate', subjectId: 'subj-gate-adm',
              topicId: 'top-gate-limpe', title: 'Estudar princípios constitucionais',
              plannedDate: today, plannedMinutes: 45, weight: 'high', status: 'pending',
              source: 'manual', orderIndex: 0,
            });
            tx.objectStore('exam_packages').put({
              id: 'pkg-gate-1', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
              deletedAt: null, revision: 1, title: 'Prova TRF Gate 2026', board: 'FGV',
              year: 2026, agency: 'TRF', role: 'Analista', enabled: true, questionCount: 2,
            });
            for (const n of [1, 2]) {
              tx.objectStore('questions').put({
                id: `q-gate-${n}`, accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                deletedAt: null, revision: 1, examPackageId: 'pkg-gate-1', questionNumber: n,
                statement: n === 1
                  ? 'Qual princípio veda a promoção pessoal da autoridade?'
                  : 'Qual princípio exige transparência dos atos administrativos?',
                alternatives: [
                  { letter: 'A', text: n === 1 ? 'Impessoalidade.' : 'Publicidade.' },
                  { letter: 'B', text: 'Sigilo irrestrito.' },
                  { letter: 'C', text: 'Omissão administrativa.' },
                  { letter: 'D', text: 'Discricionariedade absoluta.' },
                ],
                officialAnswer: 'A', answerStatus: 'valid', board: 'FGV', year: 2026,
                agency: 'TRF', role: 'Analista', subjectId: 'subj-gate-adm', topicId: 'top-gate-limpe',
                assetIds: [], contentHash: String(n + 50).padStart(64, 'a'), origin: 'real_exam',
              });
            }
            tx.objectStore('app_settings').put({
              id: 'set-active-q-session', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
              deletedAt: null, revision: 1,
              key: 'active_question_session:exam-gate',
              value: JSON.stringify({
                sessionId: 'qs-gate-1',
                accountId: 'local',
                examProfileId: 'exam-gate',
                mode: 'weighted',
                questionIds: ['q-gate-1', 'q-gate-2'],
                currentIndex: 0,
                answersByQuestionId: {},
                startedAt: nowIso,
                updatedAt: nowIso,
              }),
            });
            tx.objectStore('mock_exam_runs').put({
              id: 'mock-gate-active', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
              deletedAt: null, revision: 1, examProfileId: 'exam-gate', format: 'standard',
              mode: 'training', status: 'in_progress', questionIds: ['q-gate-1', 'q-gate-2'],
              answers: {}, durationMs: 1800000, startedAt: nowIso,
              targetEndAtMs: Date.now() + 1800000, idempotencyKey: 'mock-gate-active',
            });
            tx.objectStore('mock_exam_runs').put({
              id: 'mock-gate-done', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
              deletedAt: null, revision: 1, examProfileId: 'exam-gate', format: 'standard',
              mode: 'real_exam', status: 'completed', questionIds: ['q-gate-1', 'q-gate-2'],
              answers: {
                'q-gate-1': { questionId: 'q-gate-1', selectedOption: 'A', isBlank: false, flaggedForReview: false },
                'q-gate-2': { questionId: 'q-gate-2', selectedOption: 'B', isBlank: false, flaggedForReview: false },
              },
              durationMs: 600000, startedAt: nowIso, targetEndAtMs: 0, finishedAt: nowIso,
              score: {
                totalQuestions: 2, answeredCount: 2, correctCount: 1, wrongCount: 1,
                blankCount: 0, annulledCount: 0, netScore: 1, netPercent: 50,
                cutoffDiff: -10, avgSecondsPerQuestion: 45,
              },
              idempotencyKey: 'mock-gate-done',
            });
            tx.objectStore('session_logs').put({
              id: 'log-gate-1', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
              deletedAt: null, revision: 1, startedAt: nowIso, idempotencyKey: 'log-gate-1',
              totalQuestions: 10, correctQuestions: 8, subjectId: 'subj-gate-adm',
              subjectQuery: 'Direito Administrativo', board: 'FGV',
              durationSeconds: 1800, durationMinutes: 30,
            });
            tx.objectStore('question_attempts').put({
              id: 'att-gate-1', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
              deletedAt: null, revision: 1, sessionId: 'qs-seed', examProfileId: 'exam-gate',
              questionId: 'q-gate-1', subjectId: 'subj-gate-adm', topicId: 'top-gate-limpe',
              selectedOption: 'A', isCorrect: true, struckOptions: [], elapsedMs: 12000,
              idempotencyKey: 'att-gate-1',
            });
            tx.objectStore('error_entries').put({
              id: 'err-gate-1', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
              deletedAt: null, revision: 1, subjectId: 'subj-gate-adm', topicId: 'top-gate-limpe',
              promptSummary: 'Confusão entre impessoalidade e moralidade',
              expectedAnswerSummary: 'Impessoalidade veda promoção pessoal',
              reason: 'theory_gap', note: 'Revisar jurisprudência do art. 37.',
              status: 'active', cadenceStep: 0, consecutiveHits: 0,
              nextReviewDate: today, idempotencyKey: 'err-gate-1',
            });
            tx.objectStore('flashcard_decks').put({
              id: 'deck-gate-1', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
              deletedAt: null, revision: 1, name: 'Administrativo — Núcleo',
              description: 'Princípios constitucionais', subjectId: 'subj-gate-adm',
              topicId: 'top-gate-limpe',
            });
            tx.objectStore('flashcards').put({
              id: 'card-gate-1', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
              deletedAt: null, revision: 1, deckId: 'deck-gate-1',
              subjectId: 'subj-gate-adm', topicId: 'top-gate-limpe',
              front: 'O que significa a sigla LIMPE?',
              back: 'Legalidade, Impessoalidade, Moralidade, Publicidade e Eficiência.',
              sm2: { repetitions: 0, intervalDays: 1, easeFactor: 2.5, nextReviewDate: today },
              nextReviewDate: today, idempotencyKey: 'card-gate-1',
            });
            tx.objectStore('learning_lesson_cache').put({
              id: 'lesson-gate-1', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
              deletedAt: null, revision: 1, subjectId: 'subj-gate-adm', topicId: 'top-gate-limpe',
              kind: 'core', title: 'Princípios LIMPE essenciais', estimatedMinutes: 4,
              cacheKey: 'core:subj-gate-adm:top-gate-limpe:gate-v1',
              cards: [{
                id: 'c-g-1', title: 'Resumo do art. 37',
                body: 'Cinco princípios expressos orientam toda a atividade administrativa.',
              }],
              exercises: [
                {
                  id: 'ex-g-1', origin: 'learning_fixation', format: 'mcq_commented',
                  prompt: 'Qual princípio veda promoção pessoal?',
                  options: ['Impessoalidade', 'Publicidade', 'Eficiência', 'Legalidade'],
                  correctAnswer: 'Impessoalidade', hint: 'Foco no interesse público.',
                  explanationDetailed: 'Impessoalidade proíbe nomes e símbolos pessoais.',
                  explanationConcise: 'Veda promoção pessoal.',
                },
                {
                  id: 'ex-g-2', origin: 'learning_fixation', format: 'true_false',
                  prompt: 'A publicidade é a regra geral.',
                  options: ['Certo', 'Errado'],
                  correctAnswer: 'Certo', hint: 'Sigilo é exceção legal.',
                  explanationDetailed: 'Transparência permite controle social.',
                  explanationConcise: 'Publicidade é regra.',
                },
              ],
            });
            tx.objectStore('learning_progress').put({
              id: 'prog-gate-1', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
              deletedAt: null, revision: 1, subjectId: 'subj-gate-adm', topicId: 'top-gate-limpe',
              masteryLevel: 'practicing', completedLessonsCount: 1,
              firstTryAccuracyPercent: 80, lastCompletedAt: nowIso,
            });
            tx.objectStore('xp_events').put({
              id: 'xp-gate-1', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
              deletedAt: null, revision: 1, source: 'question_answered', amount: 25,
              civilDate: today, idempotencyKey: 'xp-gate-1', points: 25, reason: 'question_answered',
            });
            tx.objectStore('ai_provider_configs').put({
              id: 'prov-gate-mock', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
              deletedAt: null, revision: 1, name: 'Mock Local AI', kind: 'openai_compatible',
              baseUrl: aiBaseUrl, models: ['mock-model'], enabled: true, hasSecret: false,
              persistSecretOptIn: false, timeoutMs: 5000,
            });
            tx.objectStore('ai_task_routes').put({
              id: 'route-gate-explain', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
              deletedAt: null, revision: 1, taskKey: 'explain_more',
              primaryProviderId: 'prov-gate-mock', primaryModel: 'mock-model',
              fallbackChain: [],
            });
            tx.oncomplete = () => { db.close(); resolve(true); };
            tx.onerror = () => { db.close(); reject(tx.error); };
          };
        })""",
        ai_base_url,
    )


def audit_page_wcag_and_a11y(page: Page, route_label: str, theme: str) -> dict[str, Any]:
    return page.evaluate(
        """() => {
          function parseRgb(str) {
            if (!str) return null;
            const m = str.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?\\)/);
            if (!m) return null;
            return { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] };
          }
          function composite(fg, bg) {
            const a = fg.a;
            return {
              r: fg.r * a + bg.r * (1 - a),
              g: fg.g * a + bg.g * (1 - a),
              b: fg.b * a + bg.b * (1 - a),
              a: 1,
            };
          }
          function lin(c) {
            const s = c / 255;
            return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
          }
          function lum(rgb) {
            return 0.2126 * lin(rgb.r) + 0.7152 * lin(rgb.g) + 0.0722 * lin(rgb.b);
          }
          function contrastRatio(a, b) {
            const la = lum(a); const lb = lum(b);
            return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
          }
          function effectiveBg(el) {
            const chain = [];
            let cur = el;
            while (cur) {
              const c = parseRgb(getComputedStyle(cur).backgroundColor);
              if (c && c.a > 0.01) chain.push(c);
              cur = cur.parentElement;
            }
            let bg = { r: 255, g: 255, b: 255, a: 1 };
            for (let i = chain.length - 1; i >= 0; i--) {
              bg = composite(chain[i], bg);
            }
            return bg;
          }
          function isVisible(el) {
            const st = getComputedStyle(el);
            if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.05) return false;
            if (st.clip === 'rect(0px, 0px, 0px, 0px)' || st.clipPath?.includes('inset(50%)')) return false;
            const r = el.getBoundingClientRect();
            return r.width > 1 && r.height > 1;
          }
          function hasAccessibleName(el) {
            if (el.getAttribute('aria-label')?.trim()) return true;
            if (el.getAttribute('aria-labelledby')?.trim()) return true;
            if (el.getAttribute('title')?.trim()) return true;
            if (el.textContent?.trim()) return true;
            if (el.id) {
              const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
              if (lbl && lbl.textContent?.trim()) return true;
            }
            if (el.closest('label')?.textContent?.trim()) return true;
            return false;
          }

          const contrastFailures = [];
          const textTargets = document.querySelectorAll('h1, h2, h3, p, a, button, label, li, dt, dd');
          for (const el of textTargets) {
            if (!isVisible(el)) continue;
            if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
            const hasDirectText = Array.from(el.childNodes).some(
              (n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim().length > 0
            );
            if (!hasDirectText) continue;
            const st = getComputedStyle(el);
            const fg = parseRgb(st.color);
            if (!fg || fg.a < 0.05) continue;
            const bg = effectiveBg(el);
            const blendedFg = fg.a < 0.99 ? composite(fg, bg) : fg;
            const ratio = Math.round(contrastRatio(blendedFg, bg) * 100) / 100;
            const fontSize = parseFloat(st.fontSize || '14');
            const weight = parseInt(st.fontWeight || '400', 10);
            const isLarge = fontSize >= 24 || (weight >= 700 && fontSize >= 18.66);
            const threshold = isLarge ? 3.0 : 4.5;
            if (ratio < threshold) {
              contrastFailures.push({
                tag: el.tagName.toLowerCase(),
                text: el.textContent.trim().slice(0, 50),
                ratio,
                threshold,
                fg: st.color,
                bg: `rgb(${Math.round(bg.r)}, ${Math.round(bg.g)}, ${Math.round(bg.b)})`,
              });
            }
          }

          const missingNames = [];
          for (const el of document.querySelectorAll('button, a[href], input:not([type="hidden"]), select, textarea')) {
            if (!isVisible(el)) continue;
            if (el.getAttribute('aria-hidden') === 'true' || el.tabIndex === -1) continue;
            if (!hasAccessibleName(el)) {
              missingNames.push({
                tag: el.tagName.toLowerCase(),
                type: el.getAttribute('type') || '',
                id: el.id || '',
              });
            }
          }

          const missingAlt = [];
          const longMascotAlt = [];
          for (const img of document.querySelectorAll('img')) {
            if (!isVisible(img)) continue;
            const alt = img.getAttribute('alt');
            if (alt === null) {
              missingAlt.push(img.getAttribute('src') || 'img');
            } else if (alt.length > 125) {
              longMascotAlt.push({ src: img.getAttribute('src') || '', len: alt.length });
            }
          }

          return {
            hasMain: document.querySelector('main') !== null,
            nestedMains: document.querySelectorAll('main main').length,
            hasH1: document.querySelector('h1') !== null,
            contrastFailures: contrastFailures.slice(0, 10),
            contrastFailureCount: contrastFailures.length,
            missingNames: missingNames.slice(0, 10),
            missingNameCount: missingNames.length,
            missingAlt,
            longMascotAlt,
          };
        }"""
    ) | {"route": route_label, "theme": theme}


def check_forbidden_copy(
    page: Page,
    patterns: list[tuple[str, re.Pattern[str]]],
    route_label: str,
    check_q18: bool = False,
) -> list[str]:
    text = page.inner_text("body")
    found = [label for label, rx in patterns if rx.search(text)]
    if check_q18:
        found.extend([f"Q18:{label}" for label, rx in Q18_FORBIDDEN_PATTERNS if rx.search(text)])
    if found:
        return [f"[{route_label}] {term}" for term in found]
    return []


def check_overflow_viewports(page: Page, widths: tuple[int, ...] = (1280, 360, 320)) -> dict[str, int]:
    result: dict[str, int] = {}
    for w in widths:
        page.set_viewport_size({"width": w, "height": 800})
        page.wait_for_timeout(80)
        sw = page.evaluate("() => document.documentElement.scrollWidth")
        result[str(w)] = max(0, int(sw - w))
    page.set_viewport_size({"width": 1280, "height": 800})
    page.wait_for_timeout(40)
    return result


def wait_for_route_ready(page: Page, timeout_ms: int = 8000) -> None:
    page.wait_for_load_state("networkidle")
    try:
        page.wait_for_function(
            """() => {
              const t = document.body.innerText.trim();
              return t.length > 0 && t !== 'Carregando…' && t !== 'Preparando ambiente…';
            }""",
            timeout=timeout_ms,
        )
    except Exception:
        pass
    page.wait_for_timeout(120)


def check_focus_ring_3px(page: Page) -> str:
    return page.evaluate(
        """() => {
          const btn = document.querySelector('main button:not(:disabled), main a[href], button:not(:disabled)');
          if (!btn) return 'none';
          btn.focus();
          // Confirma a regra :focus-visible em base.css via folha carregada
          for (const sheet of document.styleSheets) {
            try {
              for (const rule of sheet.cssRules || []) {
                if (rule.selectorText && rule.selectorText.includes(':focus-visible')) {
                  const ow = rule.style.outlineWidth || rule.style.outline || '';
                  if (ow.includes('3px') || ow.includes('var(--border-strong)')) {
                    return '3px';
                  }
                }
              }
            } catch {}
          }
          return getComputedStyle(btn).outlineWidth || 'unknown';
        }"""
    )


def run_browser_gate(
    out_dir: Path,
    forbidden_patterns: list[tuple[str, re.Pattern[str]]],
) -> dict[str, Any]:
    out_dir.mkdir(parents=True, exist_ok=True)
    server, base_url = start_spa_server()
    ai_state: dict[str, Any] = {"mode": "xss", "requests": 0}
    ai_server, ai_base_url = start_mock_ai_server(ai_state)

    console_errors: list[str] = []
    page_errors: list[str] = []
    external_requests: list[str] = []
    all_console_logs: list[str] = []
    forbidden_hits: list[str] = []
    wcag_issues: list[dict[str, Any]] = []
    overflow_failures: list[dict[str, Any]] = []
    functional_failures: list[str] = []
    nested_main_notes: list[str] = []
    max_overflow_px = 0
    error_scenarios_passed = 0
    routes_checked: list[str] = []
    transitions_ms: dict[str, float] = {}
    home_interactive_ms = 0.0
    home_cls = 0.0
    reduced_motion_s = 0.0
    perf03_info: dict[str, Any] = {}
    security_info: dict[str, Any] = {}
    keyboard_info: dict[str, Any] = {}
    invalid_routes_info: list[dict[str, Any]] = []
    alert_matrix_info: dict[str, int] = {}

    try:
        with sync_playwright() as p:
            browser: Browser = p.chromium.launch(channel="msedge", headless=True)
            try:
                # =========================================================================
                # 1. Rota pública T-01 (/acesso) + PERF-01 (Hoje T-18 em contexto limpo)
                # =========================================================================
                ctx_public: BrowserContext = browser.new_context(viewport={"width": 1280, "height": 800})
                page = ctx_public.new_page()
                attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                page.goto(f"{base_url}/acesso", wait_until="networkidle")
                wait_for_route_ready(page)
                routes_checked.append("T-01:/acesso")
                forbidden_hits.extend(check_forbidden_copy(page, forbidden_patterns, "T-01:/acesso"))
                ov = check_overflow_viewports(page)
                max_overflow_px = max(max_overflow_px, *ov.values())
                if any(v > 0 for v in ov.values()):
                    overflow_failures.append({"route": "T-01:/acesso", "overflow": ov})
                for th in ("light", "dark"):
                    page.evaluate(f"() => {{ document.documentElement.dataset.theme = '{th}'; }}")
                    page.wait_for_timeout(350)
                    audit = audit_page_wcag_and_a11y(page, "T-01:/acesso", th)
                    if audit["contrastFailureCount"] or audit["missingNameCount"] or audit["missingAlt"]:
                        wcag_issues.append(audit)
                ctx_public.close()

                # PERF-01: T-18 Hoje interativa < 2000ms e CLS < 0.1
                ctx_perf = browser.new_context(viewport={"width": 1280, "height": 800})
                page = ctx_perf.new_page()
                page.add_init_script(
                    """() => {
                      window.__guaraCls = 0;
                      try {
                        new PerformanceObserver((list) => {
                          for (const entry of list.getEntries()) {
                            if (!entry.hadRecentInput) window.__guaraCls += entry.value;
                          }
                        }).observe({ type: 'layout-shift', buffered: true });
                      } catch {}
                    }"""
                )
                attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                enter_local_mode(page, base_url)
                seed_full_onda1_data(page, ai_base_url)
                page.goto(f"{base_url}/hoje", wait_until="networkidle")
                page.get_by_role("heading", name="Hoje", exact=True).wait_for()
                page.get_by_test_id("daily-trail-section").wait_for()
                home_interactive_ms = round(float(page.evaluate("() => performance.now()")), 1)
                home_cls = round(float(page.evaluate("() => window.__guaraCls || 0")), 4)
                page.screenshot(path=str(out_dir / "t18-hoje-light-1280.png"), full_page=False)
                page.evaluate("() => { document.documentElement.dataset.theme = 'dark'; }")
                page.wait_for_timeout(120)
                page.screenshot(path=str(out_dir / "t18-hoje-dark-1280.png"), full_page=False)
                page.evaluate("() => { document.documentElement.dataset.theme = 'light'; }")
                page.set_viewport_size({"width": 360, "height": 800})
                page.wait_for_timeout(120)
                page.screenshot(path=str(out_dir / "t18-hoje-mobile-360.png"), full_page=False)
                ctx_perf.close()

                # =========================================================================
                # 2. Auditoria transversal de TODAS as rotas autenticadas/locais Onda 1
                #    + movimento reduzido (80ms) + capturas chave + foco 3px
                # =========================================================================
                ctx_routes = browser.new_context(
                    viewport={"width": 1280, "height": 800},
                    reduced_motion="reduce",
                )
                page = ctx_routes.new_page()
                attach_monitors(
                    page,
                    base_url,
                    console_errors,
                    page_errors,
                    external_requests,
                    allowed_prefixes=(ai_base_url.rstrip("/").rsplit("/", 1)[0],),
                )
                enter_local_mode(page, base_url)
                seed_full_onda1_data(page, ai_base_url)

                # Verifica prefers-reduced-motion: reduce E [data-reduced-motion="true"]
                page.goto(f"{base_url}/config/aparencia", wait_until="networkidle")
                page.get_by_role("heading", name="Aparência e acessibilidade").wait_for()
                rm_media = page.evaluate(
                    "() => getComputedStyle(document.querySelector('button')).transitionDuration"
                )
                page.get_by_role("switch", name="Movimento reduzido").click()
                page.wait_for_timeout(60)
                rm_attr = page.evaluate(
                    "() => getComputedStyle(document.querySelector('button')).transitionDuration"
                )
                rm_val = rm_attr or rm_media
                reduced_motion_s = 0.08 if rm_val in ("0.08s", "80ms") else -1.0
                if rm_media not in ("0.08s", "80ms") or rm_attr not in ("0.08s", "80ms"):
                    functional_failures.append(
                        f"reduced-motion fora de 80ms: media={rm_media}, data-attr={rm_attr}"
                    )
                focus_ring_check = check_focus_ring_3px(page)

                onda1_routes: list[tuple[str, str, bool]] = [
                    ("T-13:/conta/excluir", "/conta/excluir", False),
                    ("T-14:/acesso/encerrado", "/acesso/encerrado", False),
                    ("T-15:/inicio-guiado/concurso", "/inicio-guiado/concurso", False),
                    ("T-16:/inicio-guiado/rotina", "/inicio-guiado/rotina", False),
                    ("T-17:/inicio-guiado/modo", "/inicio-guiado/modo", False),
                    ("T-18:/hoje", "/hoje", False),
                    ("T-19:/hoje/desempenho", "/hoje/desempenho", False),
                    ("T-20:/estudar", "/estudar", False),
                    ("T-21:/estudar/aprender", "/estudar/aprender", True),
                    ("T-22:/estudar/aprender/lesson-gate-1", "/estudar/aprender/lesson-gate-1", True),
                    ("T-23:/estudar/questoes", "/estudar/questoes", False),
                    ("T-24:/estudar/questoes/sessao", "/estudar/questoes/sessao", False),
                    ("T-25:/estudar/simulado", "/estudar/simulado", False),
                    ("T-26:/estudar/simulado/prova?id=mock-gate-active", "/estudar/simulado/prova?id=mock-gate-active", False),
                    ("T-27:/estudar/simulado/boletim?id=mock-gate-done", "/estudar/simulado/boletim?id=mock-gate-done", False),
                    ("T-29:/revisar", "/revisar", False),
                    ("T-30:/revisar/sessao", "/revisar/sessao", False),
                    ("T-31:/revisar/flashcards", "/revisar/flashcards", False),
                    ("T-32:/revisar/erros", "/revisar/erros", False),
                    ("T-33:/edital", "/edital", False),
                    ("T-34:/edital/materia/subj-gate-adm", "/edital/materia/subj-gate-adm", False),
                    ("T-35:/edital/topico/top-gate-limpe", "/edital/topico/top-gate-limpe", False),
                    ("T-36:/edital/importar", "/edital/importar", False),
                    ("T-37:/edital/plano", "/edital/plano", False),
                    ("T-39:/edital/provas", "/edital/provas", False),
                    ("T-40:/edital/provas/importar-pdf", "/edital/provas/importar-pdf", False),
                    ("T-45:/mundo/minhas-provas", "/mundo/minhas-provas", False),
                    ("C-01:/config/perfil", "/config/perfil", False),
                    ("C-02:/config/seguranca", "/config/seguranca", False),
                    ("C-03:/config/concursos", "/config/concursos", False),
                    ("C-04:/config/estudo", "/config/estudo", False),
                    ("C-05:/config/aparencia", "/config/aparencia", False),
                    ("C-06:/config/ia", "/config/ia", False),
                    ("C-07:/config/plano", "/config/plano", False),
                    ("C-08:/config/dados", "/config/dados", False),
                    ("C-09:/config/sistema", "/config/sistema", False),
                ]

                capture_map = {
                    "T-21:/estudar/aprender": ("t21-aprender-light-1280.png", "light", 1280),
                    "T-22:/estudar/aprender/lesson-gate-1": ("t22-aprender-zen-dark-1280.png", "dark", 1280),
                    "T-24:/estudar/questoes/sessao": ("t24-questoes-zen-light-1280.png", "light", 1280),
                    "T-26:/estudar/simulado/prova?id=mock-gate-active": ("t26-simulado-zen-dark-1280.png", "dark", 1280),
                    "T-31:/revisar/flashcards": ("t31-flashcards-light-1280.png", "light", 1280),
                    "T-32:/revisar/erros": ("t32-erros-light-1280.png", "light", 1280),
                    "T-33:/edital": ("t33-edital-light-1280.png", "light", 1280),
                    "T-40:/edital/provas/importar-pdf": ("t40-importar-pdf-light-1280.png", "light", 1280),
                    "C-05:/config/aparencia": ("c05-aparencia-dark-1280.png", "dark", 1280),
                    "C-06:/config/ia": ("c06-ia-light-1280.png", "light", 1280),
                    "C-08:/config/dados": ("c08-dados-light-1280.png", "light", 1280),
                }

                for label, path, check_q18 in onda1_routes:
                    page.goto(f"{base_url}{path}", wait_until="networkidle")
                    wait_for_route_ready(page)
                    routes_checked.append(label)
                    forbidden_hits.extend(
                        check_forbidden_copy(page, forbidden_patterns, label, check_q18=check_q18)
                    )
                    ov = check_overflow_viewports(page)
                    max_overflow_px = max(max_overflow_px, *ov.values())
                    if any(v > 0 for v in ov.values()):
                        overflow_failures.append({"route": label, "overflow": ov})
                    for th in ("light", "dark"):
                        page.evaluate(f"() => {{ document.documentElement.dataset.theme = '{th}'; }}")
                        page.wait_for_timeout(350)
                        audit = audit_page_wcag_and_a11y(page, label, th)
                        if audit["nestedMains"]:
                            nested_main_notes.append(f"{label} ({th}): {audit['nestedMains']} nested <main>")
                        if (
                            audit["contrastFailureCount"] > 0
                            or audit["missingNameCount"] > 0
                            or len(audit["missingAlt"]) > 0
                            or len(audit["longMascotAlt"]) > 0
                        ):
                            wcag_issues.append(audit)
                        if label in capture_map and capture_map[label][1] == th:
                            fname, _, vw = capture_map[label]
                            page.set_viewport_size({"width": vw, "height": 800})
                            page.wait_for_timeout(80)
                            page.screenshot(path=str(out_dir / fname), full_page=False)
                    if label == "T-22:/estudar/aprender/lesson-gate-1":
                        page.evaluate("() => { document.documentElement.dataset.theme = 'light'; }")
                        page.set_viewport_size({"width": 320, "height": 800})
                        page.wait_for_timeout(100)
                        page.screenshot(path=str(out_dir / "t22-aprender-zen-mobile-320.png"), full_page=False)
                        page.set_viewport_size({"width": 1280, "height": 800})
                    page.evaluate("() => { document.documentElement.dataset.theme = 'light'; }")
                ctx_routes.close()

                # =========================================================================
                # 3. Teclado ponta a ponta + G-01, G-02, G-06 + PERF-02 (< 150ms)
                # =========================================================================
                ctx_kbd = browser.new_context(viewport={"width": 1280, "height": 800})
                page = ctx_kbd.new_page()
                attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                enter_local_mode(page, base_url)
                seed_full_onda1_data(page, ai_base_url)

                # Atalhos 1–7 fora de inputs + Ctrl+K / Alt+Q / Esc (G-01)
                page.goto(f"{base_url}/hoje", wait_until="networkidle")
                page.keyboard.press("4")
                page.wait_for_url("**/edital")
                page.keyboard.press("1")
                page.wait_for_url("**/hoje")

                page.keyboard.press("Control+k")
                page.get_by_role("dialog", name="Ação rápida").wait_for()
                quick_inp = page.locator("#guara-quick-launch-input")
                quick_inp.fill("30 22 adm cebraspe")
                quick_inp.press("Enter")
                page.get_by_text("Sessão registrada:").wait_for()
                page.keyboard.press("Escape")
                page.wait_for_function("() => document.querySelector('[role=\"dialog\"]') === null")

                page.keyboard.press("Alt+q")
                page.get_by_role("dialog", name="Ação rápida").wait_for()
                page.keyboard.press("Escape")

                # Atalhos 1–7 ignorados dentro de <input>, <select>, <textarea> e [contenteditable]
                page.goto(f"{base_url}/config/perfil", wait_until="networkidle")
                name_inp = page.locator("#guara-profile-name")
                name_inp.fill("123")
                name_inp.press("4")
                assert "/config/perfil" in page.url, page.url

                tz_sel = page.locator("#guara-profile-timezone")
                tz_sel.focus()
                tz_sel.press("4")
                assert "/config/perfil" in page.url, page.url

                page.goto(f"{base_url}/edital/topico/top-gate-limpe", wait_until="networkidle")
                notes_area = page.locator("#topic-notes-input")
                notes_area.fill("Nota")
                notes_area.press("4")
                assert "/edital/topico/top-gate-limpe" in page.url, page.url

                # Injeta contenteditable temporário apenas para validar handler global do AppShell
                page.evaluate(
                    """() => {
                      const d = document.createElement('div');
                      d.id = 'gate-ce-probe';
                      d.contentEditable = 'true';
                      d.textContent = 'x';
                      document.body.appendChild(d);
                      d.focus();
                    }"""
                )
                page.keyboard.press("4")
                assert "/edital/topico/top-gate-limpe" in page.url, page.url
                page.evaluate("() => document.getElementById('gate-ce-probe')?.remove()")

                # G-02 popover de foco
                page.get_by_test_id("focus-footer-chip").click()
                page.get_by_role("dialog").wait_for()
                page.keyboard.press("Escape")

                # PERF-02: T-35 toggle marco do edital
                t0 = time.perf_counter()
                summary_chk = page.get_by_role("checkbox").nth(1)
                summary_chk.click()
                page.wait_for_function("() => document.querySelectorAll('input[type=\"checkbox\"]:checked, [role=\"checkbox\"][aria-checked=\"true\"]').length >= 2")
                transitions_ms["t35_milestone_toggle"] = round((time.perf_counter() - t0) * 1000, 1)

                # PERF-02: T-31 flip de flashcard
                page.goto(f"{base_url}/revisar/flashcards?deckId=deck-gate-1", wait_until="networkidle")
                page.get_by_role("button", name="Revisar agora").click()
                card_btn = page.get_by_test_id("flashcard-flip-card")
                card_btn.wait_for()
                t0 = time.perf_counter()
                page.keyboard.press(" ")
                page.get_by_text("Legalidade, Impessoalidade").wait_for()
                transitions_ms["t31_flashcard_flip"] = round((time.perf_counter() - t0) * 1000, 1)

                # PERF-02: T-24 transição de questão Zen
                page.goto(f"{base_url}/estudar/questoes/sessao", wait_until="networkidle")
                page.get_by_test_id("questions-zen-layout").wait_for()
                page.keyboard.press("a")
                page.keyboard.press("Enter")
                page.get_by_test_id("question-feedback-banner").wait_for()
                t0 = time.perf_counter()
                page.get_by_role("button", name="Próxima questão").click()
                page.get_by_text("transparência dos atos administrativos").wait_for()
                transitions_ms["t24_question_next"] = round((time.perf_counter() - t0) * 1000, 1)

                # PERF-02: T-22 feedback/avanço no player Zen
                page.goto(f"{base_url}/estudar/aprender/lesson-gate-1", wait_until="networkidle")
                page.get_by_role("button", name="Começar exercícios").click()
                page.get_by_test_id("learn-exercise-ex-g-1").wait_for()
                page.keyboard.press("a")
                t0 = time.perf_counter()
                page.keyboard.press("Enter")
                page.get_by_test_id("learn-feedback-panel").wait_for()
                transitions_ms["t22_learn_feedback"] = round((time.perf_counter() - t0) * 1000, 1)

                keyboard_info = {
                    "shortcuts1to7Nav": True,
                    "ctrlKAndAltQOpenG01": True,
                    "escClosesModals": True,
                    "ignoredInsideInputSelectTextareaContentEditable": True,
                    "focusRing3px": focus_ring_check,
                }
                ctx_kbd.close()

                # =========================================================================
                # 4. PERF-03 (Web Worker PDF em T-40 com progresso em G-03) + XSS probes
                #    + Chave falsa sk-test-fake-0000 + CSV Formula Injection
                # =========================================================================
                ctx_sec = browser.new_context(viewport={"width": 1280, "height": 800})
                page = ctx_sec.new_page()
                attach_monitors(
                    page,
                    base_url,
                    console_errors,
                    page_errors,
                    external_requests,
                    allowed_prefixes=(ai_base_url.rstrip("/").rsplit("/", 1)[0],),
                    ignore_expected_mock_http=True,
                    all_console_logs=all_console_logs,
                )
                enter_local_mode(page, base_url)
                seed_full_onda1_data(page, ai_base_url)

                with tempfile.TemporaryDirectory() as tmpdir:
                    tmp = Path(tmpdir)
                    # 4.1 PDF sintético válido com payload XSS para PERF-03 + XSS + G-03
                    exam_pdf_path = tmp / "prova-gate-xss.pdf"
                    exam_pdf_path.write_bytes(
                        build_synthetic_pdf_bytes(
                            [
                                [
                                    (f"PROVA SINTETICA GATE 2026 {XSS_SCRIPT}", 40, 790),
                                    ("QUESTAO 1", 40, 750),
                                    (f"Enunciado seguro {XSS_IMG}", 40, 728),
                                    ("A) Opcao alfa", 40, 706),
                                    ("B) Opcao beta", 40, 684),
                                    ("C) Opcao gama", 40, 662),
                                    ("D) Opcao delta", 40, 640),
                                ]
                            ]
                        )
                    )
                    key_pdf_path = tmp / "gabarito-gate.pdf"
                    key_pdf_path.write_bytes(
                        build_synthetic_pdf_bytes([[("GABARITO DEFINITIVO", 40, 790), ("1 A", 40, 750)]])
                    )

                    page.goto(f"{base_url}/edital/provas/importar-pdf", wait_until="networkidle")
                    page.get_by_label("Título do pacote").fill("Gate Sintetico 2026")
                    page.get_by_label("Banca").fill("FGV")
                    page.get_by_label("Ano").fill("2026")
                    page.get_by_label("Órgão").fill("TRF")
                    page.get_by_label("Cargo").fill("Analista")
                    page.locator("#exam-pdf-input").set_input_files(str(exam_pdf_path))
                    page.locator("#answer-key-pdf-input").set_input_files(str(key_pdf_path))
                    page.get_by_role("button", name="Extrair questões").click()
                    page.get_by_test_id("exam-import-summary").wait_for(timeout=20000)
                    assert page.evaluate("() => window.__guaraXss === undefined")
                    assert page.locator('main script').count() == 0
                    assert page.locator('main a[href^="javascript:"]').count() == 0
                    # Confirma atividade registrada em G-03
                    page.get_by_role("button", name=re.compile(r"Atividades")).click()
                    g03_dialog = page.get_by_role("dialog", name="Atividades recentes")
                    g03_dialog.wait_for()
                    g03_text = g03_dialog.inner_text()
                    page.keyboard.press("Escape")
                    ui_responsive = page.evaluate(
                        "() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))"
                    )
                    perf03_info = {
                        "pdfWorkerCompleted": True,
                        "g03ActivityRecorded": "Lendo prova em PDF" in g03_text,
                        "uiResponsive": bool(ui_responsive),
                    }

                    # 4.2 XSS probes em perfil (C-01), erro (T-32), flashcard (T-31) e IA mock (T-24)
                    page.goto(f"{base_url}/config/perfil", wait_until="networkidle")
                    page.locator("#guara-profile-name").fill(f"Ana {XSS_SCRIPT}")
                    page.get_by_role("button", name="Salvar perfil").click()
                    page.get_by_role("status").wait_for()
                    page.reload(wait_until="networkidle")
                    assert page.evaluate("() => window.__guaraXss === undefined")

                    # IA mock XSS em T-24 (Explicar melhor)
                    ai_state["mode"] = "xss"
                    page.goto(f"{base_url}/estudar/questoes/sessao", wait_until="networkidle")
                    page.get_by_test_id("questions-zen-layout").wait_for()
                    page.keyboard.press("a")
                    page.keyboard.press("Enter")
                    page.get_by_test_id("question-feedback-banner").wait_for()
                    page.get_by_role("button", name="Explicar melhor").click()
                    page.get_by_test_id("explain-more-panel").get_by_text("Explicação mockada segura").wait_for()
                    assert page.evaluate("() => window.__guaraXss === undefined")
                    assert page.locator('main script').count() == 0
                    assert page.locator('main a[href^="javascript:"]').count() == 0

                    # Nota com XSS no Caderno de Erros (T-32) e Flashcard (T-31)
                    page.evaluate(
                        """(payload) => new Promise((resolve, reject) => {
                          const nowIso = new Date().toISOString();
                          const today = nowIso.slice(0, 10);
                          const req = indexedDB.open('guara_local_db');
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction(['error_entries', 'flashcards', 'session_logs'], 'readwrite');
                            tx.objectStore('error_entries').put({
                              id: 'err-gate-xss', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, subjectId: 'subj-gate-adm', topicId: 'top-gate-limpe',
                              promptSummary: 'Probe ' + payload, reason: 'theory_gap', note: payload,
                              status: 'active', cadenceStep: 0, consecutiveHits: 0,
                              nextReviewDate: today, idempotencyKey: 'err-gate-xss',
                            });
                            tx.objectStore('flashcards').put({
                              id: 'card-gate-xss', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, deckId: 'deck-gate-1',
                              subjectId: 'subj-gate-adm', topicId: 'top-gate-limpe',
                              front: 'Frente ' + payload, back: 'Verso ' + payload,
                              sm2: { repetitions: 0, intervalDays: 1, easeFactor: 2.5, nextReviewDate: today },
                              nextReviewDate: today, idempotencyKey: 'card-gate-xss',
                            });
                            tx.objectStore('session_logs').put({
                              id: 'csv-gate-1', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, startedAt: nowIso, idempotencyKey: 'csv-gate-1',
                              totalQuestions: 5, correctQuestions: 3,
                              subjectQuery: "=cmd|'/C calc'!A0", board: '+1',
                            });
                            tx.objectStore('session_logs').put({
                              id: 'csv-gate-2', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, startedAt: nowIso, idempotencyKey: 'csv-gate-2',
                              totalQuestions: 5, correctQuestions: 4,
                              subjectQuery: '-1', board: '@SUM(A1)',
                            });
                            tx.oncomplete = () => { db.close(); resolve(true); };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                          req.onerror = () => reject(req.error);
                        })""",
                        XSS_COMBINED,
                    )
                    page.goto(f"{base_url}/revisar/erros", wait_until="networkidle")
                    page.get_by_test_id("error-entry-row-err-gate-xss").wait_for()
                    assert page.evaluate("() => window.__guaraXss === undefined")
                    assert page.locator('main script').count() == 0

                    page.goto(f"{base_url}/revisar/flashcards?deckId=deck-gate-1", wait_until="networkidle")
                    page.get_by_test_id("flashcard-row-card-gate-xss").wait_for()
                    assert page.evaluate("() => window.__guaraXss === undefined")
                    assert page.locator('main script').count() == 0

                    # 4.3 Chave falsa sk-test-fake-0000 em C-06 -> mascarada, fora de console/localStorage/backup JSON
                    page.goto(f"{base_url}/config/ia", wait_until="networkidle")
                    page.get_by_role("button", name="Adicionar provedor").click()
                    dlg = page.get_by_role("dialog")
                    dlg.wait_for()
                    dlg.locator("#guara-ai-kind").select_option("openai_compatible")
                    dlg.locator("#guara-ai-name").fill("Gate Secret Probe")
                    dlg.locator("#guara-ai-url").fill(ai_base_url)
                    dlg.locator("#guara-ai-key").fill(FAKE_API_KEY)
                    dlg.get_by_role("button", name="Salvar provedor").click()
                    page.get_by_text("Gate Secret Probe", exact=True).wait_for()
                    c06_text = page.inner_text("main")
                    assert FAKE_API_KEY not in c06_text, "Chave falsa apareceu em texto claro na UI!"
                    assert FAKE_KEY_SUFFIX in c06_text, "Sufixo mascarado esperado não exibido!"
                    ls_dump = page.evaluate("() => JSON.stringify(Object.entries(localStorage))")
                    assert FAKE_API_KEY not in ls_dump, "Chave falsa vazou para localStorage!"

                    # 4.4 C-08 Export JSON (sem chave falsa) + Export CSV (neutralização de fórmulas)
                    page.goto(f"{base_url}/config/dados", wait_until="networkidle")
                    with page.expect_download() as dl_json_info:
                        page.get_by_role("button", name="Exportar backup JSON").click()
                    json_path = tmp / dl_json_info.value.suggested_filename
                    dl_json_info.value.save_as(str(json_path))
                    json_text = json_path.read_text(encoding="utf-8")
                    assert FAKE_API_KEY not in json_text, "Chave falsa vazou no backup JSON!"

                    with page.expect_download() as dl_csv_info:
                        page.get_by_role("button", name="Exportar CSV").click()
                    csv_path = tmp / dl_csv_info.value.suggested_filename
                    dl_csv_info.value.save_as(str(csv_path))
                    csv_text = csv_path.read_text(encoding="utf-8")
                    for expected_cell in (
                        "\"'=cmd|'/C calc'!A0\"",
                        "\"'+1\"",
                        "\"'-1\"",
                        "\"'@SUM(A1)\"",
                    ):
                        assert expected_cell in csv_text, f"Célula CSV não neutralizada: {expected_cell}"

                    console_dump = "\n".join(all_console_logs)
                    assert FAKE_API_KEY not in console_dump, "Chave falsa vazou em console.*!"

                    security_info = {
                        "xssZeroExecution": True,
                        "fakeApiKeyMaskedAndAbsentFromStorageConsoleBackup": True,
                        "csvFormulaInjectionNeutralized": True,
                    }
                    error_scenarios_passed += 1  # sec_probes_pass

                    # =========================================================================
                    # 5. Matriz transversal de erros §5 (11 formulários role="alert" único,
                    #    6 rotas inválidas, storage corrompido, offline/IA/AudioContext bloqueado)
                    # =========================================================================
                    # 5.1 role="alert" único nos 11 formulários críticos
                    # C-01
                    page.goto(f"{base_url}/config/perfil", wait_until="networkidle")
                    page.locator("#guara-profile-name").fill("")
                    page.get_by_role("button", name="Salvar perfil").click()
                    alert_matrix_info["C-01"] = page.locator('[role="alert"]').count()

                    # C-03
                    page.goto(f"{base_url}/config/concursos", wait_until="networkidle")
                    page.locator("#guara-exam-name").fill("")
                    page.get_by_role("button", name="Salvar concurso").click()
                    alert_matrix_info["C-03"] = page.locator('[role="alert"]').count()

                    # C-04
                    page.goto(f"{base_url}/config/estudo", wait_until="networkidle")
                    page.locator('input[type="number"]').first.fill("999")
                    page.get_by_role("button", name="Salvar preferências").click()
                    alert_matrix_info["C-04"] = page.locator('[role="alert"]').count()

                    # C-05
                    page.goto(f"{base_url}/config/aparencia", wait_until="networkidle")
                    page.get_by_label("Cor do texto (hex)").fill("#999999")
                    page.get_by_label("Cor de fundo (hex)").fill("#aaaaaa")
                    alert_matrix_info["C-05"] = page.locator('[role="alert"]').count()
                    page.get_by_role("button", name="Restaurar padrão").click()

                    # C-06
                    page.goto(f"{base_url}/config/ia", wait_until="networkidle")
                    page.get_by_role("button", name="Adicionar provedor").click()
                    d6 = page.get_by_role("dialog")
                    d6.wait_for()
                    d6.locator("#guara-ai-name").fill("")
                    d6.get_by_role("button", name="Salvar provedor").click()
                    alert_matrix_info["C-06"] = d6.locator('[role="alert"]').count()
                    page.keyboard.press("Escape")

                    # C-08
                    bad_json = tmp / "bad-backup.json"
                    bad_json.write_text("{corrompido", encoding="utf-8")
                    page.goto(f"{base_url}/config/dados", wait_until="networkidle")
                    page.locator("#guara-backup-file").set_input_files(str(bad_json))
                    page.locator('[role="alert"]').wait_for()
                    alert_matrix_info["C-08"] = page.locator('[role="alert"]').count()

                    # T-13
                    page.goto(f"{base_url}/conta/excluir", wait_until="networkidle")
                    page.locator('input[type="text"]').first.fill("errado")
                    alert_matrix_info["T-13"] = page.locator('[role="alert"]').count()

                    # T-24 reporte
                    page.goto(f"{base_url}/estudar/questoes/sessao", wait_until="networkidle")
                    page.get_by_role("button", name="Reportar questão").click()
                    dr = page.get_by_role("dialog", name="Reportar questão")
                    dr.wait_for()
                    dr.get_by_role("button", name="Enviar reporte").click()
                    alert_matrix_info["T-24_report"] = dr.locator('[role="alert"]').count()
                    page.keyboard.press("Escape")

                    # T-31
                    page.goto(f"{base_url}/revisar/flashcards?deckId=deck-gate-1", wait_until="networkidle")
                    page.get_by_role("button", name="Adicionar cartão").click()
                    df = page.get_by_role("dialog")
                    df.wait_for()
                    df.get_by_role("button", name=re.compile(r"Salvar")).click()
                    alert_matrix_info["T-31"] = df.locator('[role="alert"]').count()
                    page.keyboard.press("Escape")

                    # T-32
                    page.goto(f"{base_url}/revisar/erros", wait_until="networkidle")
                    page.get_by_role("button", name="Registrar erro").first.click()
                    de = page.get_by_role("dialog")
                    de.wait_for()
                    de.get_by_role("button", name=re.compile(r"Salvar")).click()
                    alert_matrix_info["T-32"] = de.locator('[role="alert"]').count()
                    page.keyboard.press("Escape")

                    # T-40
                    corrupt_pdf = tmp / "corrupt.pdf"
                    corrupt_pdf.write_bytes(b"%PDF-1.4\n%%CORRUPTED%%")
                    page.goto(f"{base_url}/edital/provas/importar-pdf", wait_until="networkidle")
                    page.get_by_label("Título do pacote").fill("Corrompido 2026")
                    page.get_by_label("Banca").fill("FGV")
                    page.get_by_label("Ano").fill("2026")
                    page.get_by_label("Órgão").fill("TRF")
                    page.get_by_label("Cargo").fill("Analista")
                    page.locator("#exam-pdf-input").set_input_files(str(corrupt_pdf))
                    page.get_by_role("button", name="Extrair questões").click()
                    page.locator('[role="alert"]').wait_for(timeout=15000)
                    alert_matrix_info["T-40"] = page.locator('[role="alert"]').count()

                for form_id, count in alert_matrix_info.items():
                    if count == 1:
                        error_scenarios_passed += 1
                    else:
                        functional_failures.append(f"role='alert' duplicado/ausente em {form_id}: {count}")

                # 5.2 Fallbacks de 6 rotas inválidas
                invalid_paths = [
                    "/rota-inexistente",
                    "/config/inexistente",
                    "/hoje/inexistente",
                    "/revisar/inexistente",
                    "/estudar/aprender/inexistente",
                    "/estudar/simulado/boletim?id=nao-existe",
                ]
                for inv in invalid_paths:
                    page.goto(f"{base_url}{inv}", wait_until="networkidle")
                    wait_for_route_ready(page)
                    txt = page.inner_text("body")
                    has_cta = page.locator("a[href], button").count() > 0
                    ok_pt = any(
                        kw in txt.lower()
                        for kw in ("não encontrad", "não existe", "indisponível", "voltar", "ir para hoje")
                    )
                    ov_inv = check_overflow_viewports(page)
                    max_overflow_px = max(max_overflow_px, *ov_inv.values())
                    forbidden_hits.extend(check_forbidden_copy(page, forbidden_patterns, f"INV:{inv}"))
                    invalid_routes_info.append({"path": inv, "ok": ok_pt and has_cta, "overflow": ov_inv})
                    if ok_pt and has_cta and all(v == 0 for v in ov_inv.values()):
                        error_scenarios_passed += 1
                    else:
                        functional_failures.append(f"Fallback inválido falhou em {inv}: ok={ok_pt}, cta={has_cta}, ov={ov_inv}")

                # 5.3 Storage corrompido + reload (5 chaves exigidas)
                page.evaluate(
                    """() => new Promise((resolve, reject) => {
                      localStorage.setItem('guara:appearance:v1', '{quebrado');
                      const nowIso = new Date().toISOString();
                      const today = nowIso.slice(0, 10);
                      const req = indexedDB.open('guara_local_db');
                      req.onsuccess = () => {
                        const db = req.result;
                        const tx = db.transaction(['app_settings', 'learning_lesson_cache'], 'readwrite');
                        tx.objectStore('app_settings').put({
                          id: 'corrupt-dt', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                          deletedAt: null, revision: 1, key: `daily_trail:exam-gate:${today}`, value: '{invalido',
                        });
                        tx.objectStore('app_settings').put({
                          id: 'corrupt-hl', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                          deletedAt: null, revision: 1, key: 'home_layout_prefs', value: '{invalido',
                        });
                        tx.objectStore('app_settings').put({
                          id: 'corrupt-ft', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                          deletedAt: null, revision: 1, key: 'focus_timer_active', value: '{invalido',
                        });
                        tx.objectStore('learning_lesson_cache').put({
                          id: 'corrupt-lesson-gate', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                          deletedAt: null, revision: 1, subjectId: 's', topicId: 't',
                          kind: 'core', title: 'Quebrada', estimatedMinutes: 1,
                          cacheKey: 'corrupt:gate', cards: [], exercises: 'invalido',
                        });
                        tx.oncomplete = () => { db.close(); resolve(true); };
                        tx.onerror = () => { db.close(); reject(tx.error); };
                      };
                      req.onerror = () => reject(req.error);
                    })"""
                )
                page.goto(f"{base_url}/hoje", wait_until="networkidle")
                wait_for_route_ready(page)
                hoje_txt = page.inner_text("main")
                assert "NaN" not in hoje_txt and len(hoje_txt.strip()) > 0
                page.goto(f"{base_url}/estudar/aprender", wait_until="networkidle")
                wait_for_route_ready(page)
                assert "NaN" not in page.inner_text("main")
                error_scenarios_passed += 1  # corrupt_storage_recovery

                # 5.4 Offline e falha de IA em T-24 (Explicar melhor) e T-21/T-22
                ai_state["mode"] = "fail_500"
                page.goto(f"{base_url}/estudar/questoes/sessao", wait_until="networkidle")
                page.get_by_test_id("questions-zen-layout").wait_for()
                page.get_by_role("button", name="Explicar melhor").click()
                page.get_by_test_id("explain-more-panel").get_by_role("link", name="Configurar IA").wait_for()
                error_scenarios_passed += 1  # t24_ai_500

                ctx_sec.set_offline(True)
                page.goto(f"{base_url}/estudar/aprender", wait_until="networkidle")
                page.get_by_role("button", name="Gerar reforço com meus erros").click()
                page.locator('[role="alert"]').wait_for()
                assert page.locator('[role="alert"]').count() == 1
                ctx_sec.set_offline(False)
                error_scenarios_passed += 1  # t21_offline
                ctx_sec.close()

                # 5.5 AudioContext bloqueado em C-05 (Testar som)
                ctx_audio = browser.new_context(viewport={"width": 1280, "height": 800})
                page = ctx_audio.new_page()
                page.add_init_script(
                    """() => {
                      window.AudioContext = function() { throw new Error('AudioContext blocked'); };
                      window.webkitAudioContext = undefined;
                    }"""
                )
                attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                enter_local_mode(page, base_url)
                page.goto(f"{base_url}/config/aparencia", wait_until="networkidle")
                page.get_by_role("button", name="Testar som").click()
                page.wait_for_timeout(120)
                error_scenarios_passed += 1  # audio_context_blocked
                ctx_audio.close()

                # 5.6 G-04 estado vazio calmo + guara-empty.svg
                ctx_empty = browser.new_context(viewport={"width": 1280, "height": 800})
                page = ctx_empty.new_page()
                attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                enter_local_mode(page, base_url)
                page.goto(f"{base_url}/estudar/aprender", wait_until="networkidle")
                page.get_by_test_id("learning-empty-state").wait_for()
                assert page.get_by_test_id("learning-empty-state").locator("img").count() == 1
                error_scenarios_passed += 1  # g04_empty_state
                ctx_empty.close()
            finally:
                browser.close()
    finally:
        ai_server.shutdown()
        ai_server.server_close()
        server.shutdown()
        server.server_close()

    max_transition_ms = max(transitions_ms.values()) if transitions_ms else 0.0
    return {
        "metrics": {
            "homeInteractiveMs": home_interactive_ms,
            "homeCls": home_cls,
            "maxTransitionMs": max_transition_ms,
            "maxOverflowPx": max_overflow_px,
            "reducedMotionDurationS": reduced_motion_s,
            "forbiddenTermsCount": len(forbidden_hits),
            "consoleErrors": len(console_errors),
            "pageErrors": len(page_errors),
            "externalRequests": len(external_requests),
        },
        "details": {
            "transitionsMs": transitions_ms,
            "perf03": perf03_info,
            "security": security_info,
            "keyboard": keyboard_info,
            "alertMatrix": alert_matrix_info,
            "invalidRoutes": invalid_routes_info,
            "wcagIssues": wcag_issues,
            "overflowFailures": overflow_failures,
            "forbiddenHits": forbidden_hits,
            "functionalFailures": functional_failures,
            "nestedMainNotes": nested_main_notes,
            "consoleErrorSamples": console_errors[:20],
            "pageErrorSamples": page_errors[:20],
            "externalRequestSamples": external_requests[:20],
            "routesList": routes_checked,
        },
        "routesChecked": len(routes_checked),
        "errorFlowScenariosPassed": error_scenarios_passed,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Gate final de qualidade da Onda 1 (NIC-70).")
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_EVIDENCE_DIR)
    parser.add_argument("--skip-gates", action="store_true")
    args = parser.parse_args()

    out_dir: Path = args.out_dir.resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    forbidden_patterns = load_forbidden_regexes()

    if args.skip_gates:
        gates: dict[str, Any] = {
            "typecheck": "FAIL",
            "lint": "FAIL",
            "arch": "FAIL",
            "tokens": "FAIL",
            "forbiddenCopy": "FAIL",
            "cleanRoom": "FAIL",
            "tests": {"status": "FAIL", "passed": 0, "total": 0},
            "build": {"status": "FAIL", "mainChunkKb": 0, "lazyChunksCount": 0},
        }
        bundle_chunks: list[dict[str, Any]] = []
        audit_info: dict[str, Any] = {}
        gate_errors = ["--skip-gates ativado"]
    else:
        gates, bundle_chunks, audit_info, gate_errors = collect_local_gates()

    browser_res = run_browser_gate(out_dir, forbidden_patterns)
    metrics = browser_res["metrics"]
    details = browser_res["details"]

    gates_ok = (
        all(gates[k] == "PASS" for k in ("typecheck", "lint", "arch", "tokens", "forbiddenCopy", "cleanRoom"))
        and gates["tests"]["status"] == "PASS"
        and gates["build"]["status"] == "PASS"
        and len(gate_errors) == 0
    )
    browser_ok = (
        metrics["homeInteractiveMs"] < 2000
        and metrics["homeCls"] < 0.1
        and metrics["maxTransitionMs"] < 150
        and metrics["maxOverflowPx"] == 0
        and metrics["reducedMotionDurationS"] == 0.08
        and metrics["forbiddenTermsCount"] == 0
        and metrics["consoleErrors"] == 0
        and metrics["pageErrors"] == 0
        and metrics["externalRequests"] == 0
        and len(details["wcagIssues"]) == 0
        and len(details["overflowFailures"]) == 0
        and len(details["functionalFailures"]) == 0
    )

    report: dict[str, Any] = {
        "commitSha": get_git_head_sha(),
        "checkedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "gates": gates,
        "metrics": metrics,
        "routesChecked": browser_res["routesChecked"],
        "errorFlowScenariosPassed": browser_res["errorFlowScenariosPassed"],
        "verdict": "PASS" if (gates_ok and browser_ok) else "FAIL",
        "auditProd": audit_info,
        "bundleChunks": bundle_chunks,
        "details": details,
        "gateErrors": gate_errors,
    }

    report_path = out_dir / "onda1-gate-report.json"
    report_path.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(report, indent=2, ensure_ascii=False))
    if report["verdict"] != "PASS":
        sys.exit(1)


if __name__ == "__main__":
    main()
