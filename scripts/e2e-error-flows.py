"""Playwright verification for Guara C-05 happy path and screen error flows.

Serves apps/web/dist on an ephemeral loopback port (never touching 5173 or 4175),
runs Microsoft Edge headless, validates happy path + error matrix + WCAG 2.2 AA
contrast + responsive overflow + clean-room/no-forbidden-copy invariants, and shuts
down the HTTP server cleanly on exit.
"""

from __future__ import annotations

import functools
import hashlib
import http.server
import json
import re
import socketserver
import sys
import tempfile
import threading
from pathlib import Path
from typing import Any

from playwright.sync_api import Page, sync_playwright

REPO_ROOT = Path(__file__).resolve().parent.parent
DIST_DIR = REPO_ROOT / "apps" / "web" / "dist"
FORBIDDEN_CHECKER = REPO_ROOT / "scripts" / "check-forbidden-ui.mjs"
APPEARANCE_KEY = "guara:appearance:v1"
LEGACY_THEME_KEY = "guara_visual_theme"
MAX_BACKUP_BYTES = 10 * 1024 * 1024


def compute_canonical_sha256(data: Any) -> str:
    canonical = json.dumps(data, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def load_forbidden_regexes() -> list[tuple[str, re.Pattern[str]]]:
    source = FORBIDDEN_CHECKER.read_text(encoding="utf-8")
    matches = re.findall(r"label:\s*'([^']+)',\s*regex:\s*/([^/]+)/gi", source)
    return [(label, re.compile(pattern, re.IGNORECASE)) for label, pattern in matches]


class SpaHandler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self) -> None:
        request_path = self.path.split("?", 1)[0].split("#", 1)[0]
        candidate = (DIST_DIR / request_path.lstrip("/")).resolve()
        if (
            request_path != "/"
            and candidate.is_file()
            and str(candidate).startswith(str(DIST_DIR.resolve()))
        ):
            return super().do_GET()
        if "." not in Path(request_path).name:
            self.path = "/index.html"
        return super().do_GET()

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        return


def start_ephemeral_server() -> tuple[socketserver.TCPServer, str]:
    if not (DIST_DIR / "index.html").is_file():
        raise FileNotFoundError(f"apps/web/dist/index.html not found at {DIST_DIR}")
    handler = functools.partial(SpaHandler, directory=str(DIST_DIR))
    socketserver.TCPServer.allow_reuse_address = True
    server = socketserver.TCPServer(("127.0.0.1", 0), handler)
    port = server.server_address[1]
    assert port not in (5173, 4175), f"Unexpected reserved port selected: {port}"
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, f"http://127.0.0.1:{port}"


def attach_monitors(
    page: Page,
    base_url: str,
    console_errors: list[str],
    page_errors: list[str],
    external_requests: list[str],
) -> None:
    page.on(
        "console",
        lambda msg: console_errors.append(msg.text) if msg.type == "error" else None,
    )
    page.on("pageerror", lambda err: page_errors.append(str(err)))
    page.on(
        "request",
        lambda req: external_requests.append(req.url)
        if req.url.startswith("http") and not req.url.startswith(base_url)
        else None,
    )


def assert_no_forbidden_copy(
    page: Page,
    patterns: list[tuple[str, re.Pattern[str]]],
    scenario: str,
) -> None:
    visible_text = page.inner_text("body")
    found = [label for label, regex in patterns if regex.search(visible_text)]
    if found:
        raise AssertionError(f"[{scenario}] Termos proibidos visiveis na tela: {found}")


def measure_contrast(page: Page, selector: str) -> dict[str, Any]:
    return page.evaluate(
        """(sel) => {
            function parseRgb(str) {
              const m = str.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?\\)/);
              if (!m) return null;
              return { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] };
            }
            function lin(c) {
              const s = c / 255;
              return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
            }
            function lum(rgb) {
              return 0.2126 * lin(rgb.r) + 0.7152 * lin(rgb.g) + 0.0722 * lin(rgb.b);
            }
            function ratio(a, b) {
              const la = lum(a); const lb = lum(b);
              return Math.round(((Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)) * 100) / 100;
            }
            const el = document.querySelector(sel);
            if (!el) return { found: false };
            const fg = parseRgb(getComputedStyle(el).color);
            let cur = el;
            let bg = null;
            while (cur) {
              const c = parseRgb(getComputedStyle(cur).backgroundColor);
              if (c && c.a > 0.01) { bg = c; break; }
              cur = cur.parentElement;
            }
            if (!fg || !bg) return { found: true, ratio: null };
            return { found: true, ratio: ratio(fg, bg) };
        }""",
        selector,
    )


def enter_local_mode(page: Page, base_url: str) -> None:
    page.goto(f"{base_url}/", wait_until="networkidle")
    page.get_by_role("button", name="Continuar sem conta no modo local").click()
    page.wait_for_url("**/hoje")
    page.wait_for_load_state("networkidle")


def run_suite() -> dict[str, Any]:
    server, base_url = start_ephemeral_server()
    forbidden_patterns = load_forbidden_regexes()
    console_errors: list[str] = []
    page_errors: list[str] = []
    external_requests: list[str] = []
    results: dict[str, Any] = {
        "baseUrl": base_url,
        "scenarios": {},
    }

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(channel="msedge", headless=True)
            try:
                # 1. Fluxo feliz C-05 + persistencia + unificacao Sidebar/MobileHeader + WCAG AA + overflow
                ctx_happy = browser.new_context(viewport={"width": 1280, "height": 800})
                page = ctx_happy.new_page()
                attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                enter_local_mode(page, base_url)
                page.goto(f"{base_url}/config/aparencia", wait_until="networkidle")
                page.get_by_role("heading", name="Aparência e acessibilidade").wait_for()
                assert_no_forbidden_copy(page, forbidden_patterns, "c05_initial")

                # Tema Claro -> Escuro -> Sistema e sincronia com Sidebar
                page.get_by_role("button", name="Escuro", exact=True).click()
                assert page.evaluate("document.documentElement.dataset.theme") == "dark"
                sidebar_toggle_dark = page.get_by_role("button", name="Ativar tema claro", exact=True)
                assert sidebar_toggle_dark.is_visible()
                contrast_dark_h2 = measure_contrast(page, "h2")
                assert (contrast_dark_h2["ratio"] or 0) >= 4.5, contrast_dark_h2

                # Toggle pela Sidebar reflete imediatamente em C-05
                sidebar_toggle_dark.click()
                assert page.evaluate("document.documentElement.dataset.theme") == "light"
                assert (
                    page.get_by_role("button", name="Claro", exact=True).get_attribute("aria-pressed")
                    == "true"
                )

                # Preset + contraste claro AA
                page.get_by_role("button", name="Eucalipto da Serra").click()
                assert "Aprovado AA" in page.get_by_test_id("aa-status").inner_text()
                contrast_light_h2 = measure_contrast(page, "h2")
                assert (contrast_light_h2["ratio"] or 0) >= 4.5, contrast_light_h2

                # Fonte 115%, Densidade Compacta, Volume, Testar som, Movimento reduzido
                font_slider = page.get_by_label("Tamanho da fonte")
                font_slider.fill("115")
                font_slider.dispatch_event("input")
                assert page.evaluate("document.documentElement.style.getPropertyValue('--font-scale')") == "1.15"
                assert font_slider.get_attribute("aria-valuetext") == "115%"

                page.get_by_role("button", name="Compacta", exact=True).click()
                assert page.evaluate("document.documentElement.dataset.density") == "compact"

                vol_slider = page.get_by_label("Volume")
                vol_slider.fill("40")
                vol_slider.dispatch_event("input")
                assert page.get_by_test_id("sound-volume-value").inner_text() == "40%"

                page.get_by_role("button", name="Testar som").click()

                motion_switch = page.get_by_role("switch", name="Movimento reduzido")
                motion_switch.click()
                assert page.evaluate("document.documentElement.dataset.reducedMotion") == "true"
                reduced_duration = page.evaluate(
                    "getComputedStyle(document.querySelector('button')).transitionDuration"
                )
                assert reduced_duration in ("0.08s", "80ms"), f"Unexpected reduced motion: {reduced_duration}"

                # Reload confirma persistencia completa
                page.reload(wait_until="networkidle")
                page.get_by_role("heading", name="Aparência e acessibilidade").wait_for()
                assert page.evaluate("document.documentElement.dataset.theme") == "light"
                assert page.evaluate("document.documentElement.dataset.density") == "compact"
                assert page.evaluate("document.documentElement.style.getPropertyValue('--font-scale')") == "1.15"
                assert page.evaluate("document.documentElement.dataset.reducedMotion") == "true"
                persisted = json.loads(page.evaluate(f"localStorage.getItem('{APPEARANCE_KEY}')"))
                assert persisted["presetId"] == "eucalipto-serra"
                assert persisted["fontScale"] == 1.15
                assert persisted["density"] == "compact"
                assert persisted["soundVolume"] == 40
                assert persisted["reducedMotion"] is True

                # Overflow 0 px em 1280, 360 e 320 px (com fonte em 115%) e aria-label mobile
                overflow: dict[str, int] = {}
                for width in (1280, 360, 320):
                    page.set_viewport_size({"width": width, "height": 800})
                    page.wait_for_timeout(120)
                    scroll_w = page.evaluate("document.documentElement.scrollWidth")
                    overflow[str(width)] = max(0, scroll_w - width)
                    assert overflow[str(width)] == 0, f"Overflow {overflow[str(width)]}px at {width}px"

                # MobileHeader drawer theme button aria-label unificado
                page.set_viewport_size({"width": 360, "height": 800})
                page.get_by_role("button", name="Abrir menu").click()
                mobile_theme_btn = page.get_by_role("button", name="Ativar tema escuro")
                mobile_theme_btn.wait_for()
                mobile_theme_btn.click()
                assert page.evaluate("document.documentElement.dataset.theme") == "dark"
                page.keyboard.press("Escape")

                results["scenarios"]["c05_happy_path"] = {
                    "status": "PASS",
                    "contrastDarkH2": contrast_dark_h2["ratio"],
                    "contrastLightH2": contrast_light_h2["ratio"],
                    "reducedMotionDuration": reduced_duration,
                    "overflowPx": overflow,
                    "mobileDrawerThemeSynced": True,
                    "persisted": persisted,
                }
                ctx_happy.close()

                # 2. Erro de contraste baixo (< 4,5:1) -> alerta AA unico + Restaurar padrao
                ctx_contrast = browser.new_context(viewport={"width": 1280, "height": 800})
                page = ctx_contrast.new_page()
                attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                enter_local_mode(page, base_url)
                page.goto(f"{base_url}/config/aparencia", wait_until="networkidle")
                page.get_by_role("heading", name="Aparência e acessibilidade").wait_for()

                page.get_by_label("Cor do texto (hex)").fill("#999999")
                page.get_by_label("Cor de fundo (hex)").fill("#aaaaaa")
                alerts = page.locator('[role="alert"]')
                assert alerts.count() == 1, f"Esperado 1 alerta AA, obtido {alerts.count()}"
                alert_text = alerts.first.inner_text()
                assert "Contraste insuficiente" in alert_text, alert_text
                assert_no_forbidden_copy(page, forbidden_patterns, "error_low_contrast")

                page.get_by_role("button", name="Restaurar padrão").click()
                assert page.locator('[role="alert"]').count() == 0
                assert "Aprovado AA" in page.get_by_test_id("aa-status").inner_text()
                assert page.evaluate("document.documentElement.style.getPropertyValue('--text')") == ""
                results["scenarios"]["error_low_contrast_and_restore"] = {
                    "status": "PASS",
                    "alertCountBeforeRestore": 1,
                    "alertMessage": alert_text,
                }
                ctx_contrast.close()

                # 3. Injecao CSS / hex malformado
                ctx_inject = browser.new_context(viewport={"width": 1280, "height": 800})
                page = ctx_inject.new_page()
                attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                enter_local_mode(page, base_url)
                page.goto(f"{base_url}/config/aparencia", wait_until="networkidle")
                page.get_by_role("heading", name="Aparência e acessibilidade").wait_for()

                text_input = page.get_by_label("Cor do texto (hex)")
                for bad_value in ("red; background:url(x)", "#zzzzzz"):
                    text_input.fill(bad_value)
                    assert text_input.get_attribute("aria-invalid") == "true"
                    assert "hexadecimal" in page.locator('[role="alert"]').first.inner_text().lower()
                    assert page.evaluate("document.documentElement.style.getPropertyValue('--text')") == ""
                    stored_raw = page.evaluate(f"localStorage.getItem('{APPEARANCE_KEY}')")
                    if stored_raw:
                        assert bad_value not in stored_raw

                results["scenarios"]["error_malformed_hex_and_css_injection"] = {"status": "PASS"}
                ctx_inject.close()

                # 4. guara:appearance:v1 corrompido (JSON quebrado e valores fora de faixa)
                corrupt_cases = [
                    ("broken_json", "{corrompido", "1", "comfortable"),
                    (
                        "out_of_range_and_bad_color",
                        json.dumps(
                            {
                                "themeMode": "neon",
                                "presetId": "desconhecido",
                                "density": "gigante",
                                "fontScale": 99,
                                "soundVolume": -50,
                                "customColors": {"accent": "red; background:url(x)"},
                            }
                        ),
                        "1.3",
                        "comfortable",
                    ),
                ]
                for case_name, raw_payload, expected_scale, expected_density in corrupt_cases:
                    ctx_corrupt = browser.new_context(viewport={"width": 1280, "height": 800})
                    ctx_corrupt.add_init_script(
                        f"localStorage.setItem({json.dumps(APPEARANCE_KEY)}, {json.dumps(raw_payload)});"
                    )
                    page = ctx_corrupt.new_page()
                    attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                    page.goto(f"{base_url}/acesso", wait_until="networkidle")
                    page.get_by_role("heading", name="Comece seus estudos no seu ritmo").wait_for()
                    actual_scale = page.evaluate(
                        "document.documentElement.style.getPropertyValue('--font-scale')"
                    )
                    actual_density = page.evaluate("document.documentElement.dataset.density")
                    actual_accent = page.evaluate(
                        "document.documentElement.style.getPropertyValue('--accent')"
                    )
                    assert actual_scale == expected_scale, (case_name, actual_scale)
                    assert actual_density == expected_density, (case_name, actual_density)
                    assert actual_accent == "", (case_name, actual_accent)
                    assert_no_forbidden_copy(page, forbidden_patterns, f"corrupt_{case_name}")
                    ctx_corrupt.close()
                results["scenarios"]["error_corrupt_local_storage_boot"] = {"status": "PASS"}

                # 5. AudioContext bloqueado / indisponivel ao clicar em Testar som
                ctx_audio = browser.new_context(viewport={"width": 1280, "height": 800})
                ctx_audio.add_init_script(
                    """
                    window.AudioContext = function() { throw new Error('AudioContext blocked'); };
                    window.webkitAudioContext = undefined;
                    """
                )
                page = ctx_audio.new_page()
                attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                enter_local_mode(page, base_url)
                page.goto(f"{base_url}/config/aparencia", wait_until="networkidle")
                page.get_by_role("heading", name="Aparência e acessibilidade").wait_for()
                page.get_by_role("button", name="Testar som").click()
                page.get_by_text("Áudio indisponível neste navegador.").wait_for()
                results["scenarios"]["error_audio_context_blocked"] = {"status": "PASS"}
                ctx_audio.close()

                # 6. Rotas invalidas (/rota-inexistente e /config/inexistente)
                ctx_routes = browser.new_context(viewport={"width": 1280, "height": 800})
                page = ctx_routes.new_page()
                attach_monitors(page, base_url, console_errors, page_errors, external_requests)

                page.goto(f"{base_url}/rota-inexistente", wait_until="networkidle")
                page.get_by_role("heading", name="Página não encontrada").wait_for()
                assert_no_forbidden_copy(page, forbidden_patterns, "not_found_root")
                page.get_by_role("link", name="Ir para Hoje").first.click()
                page.wait_for_url("**/hoje")
                page.get_by_role("heading", name="Hoje").wait_for()

                page.goto(f"{base_url}/config/inexistente", wait_until="networkidle")
                page.get_by_role("heading", name="Categoria não encontrada").wait_for()
                settings_links = page.locator('nav[aria-label="Categorias de configurações"] a').count()
                assert settings_links == 9, f"Esperado 9 categorias, obtido {settings_links}"
                assert_no_forbidden_copy(page, forbidden_patterns, "not_found_settings")
                page.get_by_role("link", name="Abrir Aparência e acessibilidade").click()
                page.wait_for_url("**/config/aparencia")
                page.get_by_role("heading", name="Aparência e acessibilidade").wait_for()

                results["scenarios"]["error_invalid_routes"] = {
                    "status": "PASS",
                    "settingsCategoriesVisible": settings_links,
                }
                ctx_routes.close()

                # 7. NIC-74 fluxo feliz completo (C-01, C-03, C-08, C-09, T-13 -> T-14 -> T-01)
                ctx_nic74 = browser.new_context(
                    viewport={"width": 1280, "height": 800},
                    accept_downloads=True,
                )
                page = ctx_nic74.new_page()
                attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                enter_local_mode(page, base_url)

                # C-01: 9 categorias em 2 colunas, salvar nome + fuso, reload
                page.goto(f"{base_url}/config/perfil", wait_until="networkidle")
                page.get_by_role("heading", name="Perfil", exact=True).wait_for()
                settings_links_n = page.locator('nav[aria-label="Categorias de configurações"] a').count()
                assert settings_links_n == 9, f"Esperado 9 categorias, obtido {settings_links_n}"
                nav_box = page.locator('nav[aria-label="Categorias de configurações"]').bounding_box()
                section_box = page.locator('main section').first.bounding_box()
                assert nav_box and section_box and nav_box["x"] < section_box["x"], (
                    "Layout desktop de configuracoes deve estar em 2 colunas"
                )
                assert_no_forbidden_copy(page, forbidden_patterns, "c01_perfil")

                name_input = page.get_by_label("Nome de exibição")
                name_input.fill("")
                page.get_by_role("button", name="Salvar perfil").click()
                assert page.locator('[role="alert"]').count() == 1
                name_input.fill("Ana Beatriz")
                page.get_by_label("Fuso horário").select_option("America/Manaus")
                page.get_by_role("button", name="Salvar perfil").click()
                page.get_by_text("Perfil salvo neste dispositivo.").wait_for()
                page.reload(wait_until="networkidle")
                page.get_by_role("heading", name="Perfil", exact=True).wait_for()
                page.wait_for_function(
                    "() => document.querySelector('#guara-profile-name')?.value === 'Ana Beatriz'"
                )
                assert page.get_by_label("Fuso horário").input_value() == "America/Manaus"

                # C-03: Perfil da Prova CRUD + Refazer configuracao inicial -> /inicio-guiado/concurso
                page.get_by_role("link", name="Concursos e metas").click()
                page.wait_for_url("**/config/concursos")
                page.get_by_role("heading", name="Concursos e metas").wait_for()
                assert_no_forbidden_copy(page, forbidden_patterns, "c03_concursos")

                page.get_by_label("Nome do concurso").fill("Receita Federal 2027")
                page.get_by_label("Categoria ou tipo de prova").select_option("Fiscal")
                page.get_by_label("Exame ou instituição alvo").fill("Auditor-Fiscal")
                page.get_by_label("Banca padrão (opcional)").fill("Cebraspe")
                page.get_by_role("button", name="Certo/Errado").click()
                page.get_by_role("button", name="Superior").click()
                page.get_by_label("Data prevista da prova").fill("2027-06-20")
                page.get_by_label("Área do radar").fill("Fiscal e Tributária")
                page.get_by_label("Palavras-chave do radar").fill("auditor, receita, tributos")
                page.get_by_label("Orientações para IA").fill("Focar em legislação seca.")
                page.get_by_role("button", name="Salvar concurso").click()
                page.get_by_text("Receita Federal 2027").wait_for()

                page.get_by_role("button", name="Arquivar").click()
                page.get_by_text("Arquivado", exact=True).wait_for()
                page.get_by_role("button", name="Reativar").click()
                page.get_by_text("Ativo", exact=True).wait_for()

                page.reload(wait_until="networkidle")
                page.get_by_text("Receita Federal 2027").wait_for()

                page.get_by_role("link", name="Refazer configuração inicial").click()
                page.wait_for_url("**/inicio-guiado/concurso")
                page.goto(f"{base_url}/config/concursos", wait_until="networkidle")
                page.get_by_text("Receita Federal 2027").wait_for()

                # Seed sessao via G-01 + sessoes com formulas maliciosas no IndexedDB para teste CSV real
                page.keyboard.press("Control+k")
                quick_input = page.get_by_label("Buscar tela ou lançar sessão rápida")
                quick_input.wait_for()
                quick_input.fill("30 22 adm cebraspe")
                page.keyboard.press("Enter")
                page.get_by_text("Sessão registrada: 22/30 em adm (cebraspe)").wait_for()
                page.keyboard.press("Escape")

                page.evaluate(
                    """() => new Promise((resolve, reject) => {
                      const req = indexedDB.open('guara_local_db');
                      req.onerror = () => reject(req.error);
                      req.onsuccess = () => {
                        const db = req.result;
                        const tx = db.transaction('session_logs', 'readwrite');
                        const store = tx.objectStore('session_logs');
                        const now = '2026-12-31T15:00:00.000Z';
                        const samples = [
                          { id: 'csv-1', subjectQuery: "=cmd|'/C calc'!A0", board: '+1' },
                          { id: 'csv-2', subjectQuery: '-1', board: '@SUM(A1)' },
                        ];
                        for (const item of samples) {
                          store.put({
                            id: item.id,
                            accountId: 'local',
                            createdAt: now,
                            updatedAt: now,
                            deletedAt: null,
                            revision: 1,
                            startedAt: now,
                            idempotencyKey: 'idem-' + item.id,
                            totalQuestions: 10,
                            correctQuestions: 5,
                            subjectQuery: item.subjectQuery,
                            board: item.board,
                          });
                        }
                        tx.oncomplete = () => { db.close(); resolve(true); };
                        tx.onerror = () => { db.close(); reject(tx.error); };
                      };
                    })"""
                )

                # C-08: Export JSON + reimport com previa (novos vs duplicados) + Export CSV
                page.get_by_role("link", name="Sincronização e dados").click()
                page.wait_for_url("**/config/dados")
                page.get_by_role("heading", name="Sincronização e dados").wait_for()
                assert_no_forbidden_copy(page, forbidden_patterns, "c08_dados")

                with tempfile.TemporaryDirectory() as tmp_dir:
                    tmp_path = Path(tmp_dir)
                    with page.expect_download() as dl_json_info:
                        page.get_by_role("button", name="Exportar backup JSON").click()
                    dl_json = dl_json_info.value
                    json_export_path = tmp_path / dl_json.suggested_filename
                    dl_json.save_as(str(json_export_path))
                    exported_raw = json_export_path.read_text(encoding="utf-8")
                    exported_obj = json.loads(exported_raw)
                    assert exported_obj["format"] == "guara-backup"
                    assert exported_obj["schemaVersion"] == 1
                    assert re.fullmatch(r"[a-f0-9]{64}", exported_obj["checksumSha256"])
                    for forbidden_key in ("apiKey", "token", "secret", "password", "recoveryCode", "authorization"):
                        assert f'"{forbidden_key}"' not in exported_raw

                    # Reimporta o mesmo arquivo -> 0 novos / duplicados
                    file_input = page.get_by_label("Selecionar arquivo de backup JSON")
                    file_input.set_input_files(str(json_export_path))
                    page.get_by_test_id("backup-import-preview").wait_for()
                    assert page.get_by_test_id("preview-exams-new").inner_text() == "0"
                    assert int(page.get_by_test_id("preview-exams-dup").inner_text()) >= 1
                    assert page.get_by_test_id("preview-sessions-new").inner_text() == "0"
                    assert int(page.get_by_test_id("preview-sessions-dup").inner_text()) >= 3
                    page.get_by_role("button", name="Cancelar prévia").click()

                    # Modifica uma copia adicionando 1 nova sessao valida + checksum recalculado
                    modified_obj = json.loads(exported_raw)
                    now_iso = "2026-12-31T16:00:00.000Z"
                    modified_obj["data"]["sessionLogs"].append(
                        {
                            "id": "sess-import-new",
                            "accountId": "local",
                            "createdAt": now_iso,
                            "updatedAt": now_iso,
                            "deletedAt": None,
                            "revision": 1,
                            "startedAt": now_iso,
                            "idempotencyKey": "idem-sess-import-new",
                            "totalQuestions": 20,
                            "correctQuestions": 18,
                            "subjectQuery": "constitucional",
                            "board": "fgv",
                        }
                    )
                    modified_obj["checksumSha256"] = compute_canonical_sha256(modified_obj["data"])
                    modified_path = tmp_path / "backup-modified.json"
                    modified_path.write_text(json.dumps(modified_obj), encoding="utf-8")
                    file_input.set_input_files(str(modified_path))
                    page.get_by_test_id("backup-import-preview").wait_for()
                    assert page.get_by_test_id("preview-sessions-new").inner_text() == "1"
                    assert int(page.get_by_test_id("preview-sessions-dup").inner_text()) >= 3
                    page.get_by_role("button", name="Aplicar importação").click()
                    page.get_by_text("Importação concluída:").wait_for()

                    # Export CSV e validacao anti formula injection
                    with page.expect_download() as dl_csv_info:
                        page.get_by_role("button", name="Exportar CSV").click()
                    dl_csv = dl_csv_info.value
                    csv_path = tmp_path / dl_csv.suggested_filename
                    dl_csv.save_as(str(csv_path))
                    csv_text = csv_path.read_text(encoding="utf-8")
                    assert "\"'=cmd|'/C calc'!A0\"" in csv_text, csv_text
                    assert "\"'+1\"" in csv_text, csv_text
                    assert "\"'-1\"" in csv_text, csv_text
                    assert "\"'@SUM(A1)\"" in csv_text, csv_text

                # C-09: Sobre, versao, Termos e Privacidade (zero links quebrados)
                page.get_by_role("link", name="Notificações e sistema").click()
                page.wait_for_url("**/config/sistema")
                page.get_by_role("heading", name="Notificações e sistema").wait_for()
                assert_no_forbidden_copy(page, forbidden_patterns, "c09_sistema")
                assert page.get_by_test_id("app-version").inner_text() == "0.1.0"
                broken_links = page.evaluate(
                    """() => Array.from(document.querySelectorAll('main a'))
                      .filter(a => !a.getAttribute('href') || a.getAttribute('href') === '#')
                      .length"""
                )
                assert broken_links == 0, f"Links quebrados em C-09: {broken_links}"
                page.get_by_role("button", name="Ler Termos de Uso").click()
                page.get_by_role("dialog").wait_for()
                page.keyboard.press("Escape")
                page.get_by_role("button", name="Ler Política de Privacidade").click()
                page.get_by_role("dialog").wait_for()
                page.keyboard.press("Escape")

                # T-13 -> T-14 -> T-01 (apagar dados locais + backup antes + EXCLUIR case-sensitive)
                page.goto(f"{base_url}/conta/excluir", wait_until="networkidle")
                page.get_by_role("heading", name="Apagar dados locais").wait_for()
                assert_no_forbidden_copy(page, forbidden_patterns, "t13_excluir")

                with page.expect_download() as dl_wipe_backup:
                    page.get_by_role("button", name="Baixar backup agora").click()
                assert dl_wipe_backup.value.suggested_filename.endswith(".json")

                wipe_btn = page.get_by_role("button", name="Apagar todos os dados locais")
                assert wipe_btn.is_disabled()
                assert page.locator('[role="alert"]').count() == 0

                confirm_input = page.get_by_label("Digite EXCLUIR para confirmar")
                for bad_confirm in ("excluir", "EXCL"):
                    confirm_input.fill(bad_confirm)
                    assert wipe_btn.is_disabled(), f"Botao nao deveria liberar para {bad_confirm!r}"
                    assert page.locator('[role="alert"]').count() == 1, (
                        f"Esperado 1 role=alert para {bad_confirm!r}"
                    )

                confirm_input.fill("EXCLUIR")
                assert page.locator('[role="alert"]').count() == 0
                assert wipe_btn.is_enabled()

                # Overflow check em T-13 em 1280/360/320
                for width in (1280, 360, 320):
                    page.set_viewport_size({"width": width, "height": 800})
                    page.wait_for_timeout(80)
                    assert page.evaluate("document.documentElement.scrollWidth") <= width, (
                        f"Overflow em T-13 com {width}px"
                    )
                page.set_viewport_size({"width": 1280, "height": 800})

                wipe_btn.click()
                page.wait_for_url("**/acesso/encerrado")
                page.get_by_role("heading", name="Dados locais apagados").wait_for()
                assert_no_forbidden_copy(page, forbidden_patterns, "t14_encerrado")

                assert page.evaluate(f"localStorage.getItem('{APPEARANCE_KEY}')") is None
                assert page.evaluate(f"localStorage.getItem('{LEGACY_THEME_KEY}')") is None
                remaining_counts = page.evaluate(
                    """() => new Promise((resolve, reject) => {
                      const req = indexedDB.open('guara_local_db');
                      req.onerror = () => reject(req.error);
                      req.onsuccess = () => {
                        const db = req.result;
                        const names = ['app_settings', 'exam_profiles', 'session_logs', 'xp_events'];
                        const tx = db.transaction(names, 'readonly');
                        const counts = {};
                        let pending = names.length;
                        for (const name of names) {
                          const cReq = tx.objectStore(name).count();
                          cReq.onsuccess = () => {
                            counts[name] = cReq.result;
                            pending -= 1;
                            if (pending === 0) {
                              db.close();
                              resolve(counts);
                            }
                          };
                          cReq.onerror = () => { db.close(); reject(cReq.error); };
                        }
                      };
                    })"""
                )
                assert all(v == 0 for v in remaining_counts.values()), remaining_counts

                page.get_by_role("link", name="Voltar para boas-vindas").click()
                page.wait_for_url("**/acesso")
                page.get_by_role("heading", name="Comece seus estudos no seu ritmo").wait_for()
                page.goto(f"{base_url}/", wait_until="networkidle")
                page.wait_for_url("**/acesso")

                results["scenarios"]["nic74_happy_path_and_wipe"] = {
                    "status": "PASS",
                    "remainingCountsAfterWipe": remaining_counts,
                    "csvFormulaNeutralized": True,
                    "redoOnboardingRoute": "/inicio-guiado/concurso",
                }
                ctx_nic74.close()

                # 8. NIC-74 matriz de erros em C-08 (JSON corrompido, checksum, segredo, extra, >10 MB) + overflow 1280/360/320
                ctx_nic74_err = browser.new_context(viewport={"width": 1280, "height": 800})
                page = ctx_nic74_err.new_page()
                attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                enter_local_mode(page, base_url)
                page.goto(f"{base_url}/config/dados", wait_until="networkidle")
                page.get_by_role("heading", name="Sincronização e dados").wait_for()

                now_iso = "2026-12-31T15:00:00.000Z"
                base_data = {
                    "profile": {
                        "displayName": "Teste",
                        "timezone": "America/Sao_Paulo",
                        "updatedAt": now_iso,
                    },
                    "examProfiles": [],
                    "sessionLogs": [],
                    "xpEvents": [],
                }
                base_env = {
                    "format": "guara-backup",
                    "schemaVersion": 1,
                    "exportedAt": now_iso,
                    "accountScope": "local",
                    "checksumSha256": compute_canonical_sha256(base_data),
                    "data": base_data,
                }

                with tempfile.TemporaryDirectory() as tmp_dir:
                    tmp_path = Path(tmp_dir)
                    file_input = page.get_by_label("Selecionar arquivo de backup JSON")

                    error_cases = [
                        ("malformed_json", b"{corrompido", "json"),
                        (
                            "tampered_checksum",
                            json.dumps({**base_env, "checksumSha256": "0" * 64}).encode("utf-8"),
                            "integridade",
                        ),
                        (
                            "secret_api_key",
                            json.dumps({**base_env, "data": {**base_data, "apiKey": "sk-123"}}).encode("utf-8"),
                            "sensível",
                        ),
                        (
                            "secret_token",
                            json.dumps({**base_env, "data": {**base_data, "token": "tok-123"}}).encode("utf-8"),
                            "sensível",
                        ),
                        (
                            "secret_field",
                            json.dumps({**base_env, "data": {**base_data, "secret": "s-123"}}).encode("utf-8"),
                            "sensível",
                        ),
                        (
                            "unknown_strict_field",
                            json.dumps({**base_env, "campoExtra": True}).encode("utf-8"),
                            "desconhecido",
                        ),
                        (
                            "oversized_10mb",
                            b"a" * (MAX_BACKUP_BYTES + 1),
                            "10 mb",
                        ),
                    ]

                    case_results: dict[str, str] = {}
                    for case_name, content, expected_word in error_cases:
                        bad_path = tmp_path / f"{case_name}.json"
                        bad_path.write_bytes(content)
                        file_input.set_input_files(str(bad_path))
                        page.locator('[role="alert"]').first.wait_for()
                        assert page.locator('[role="alert"]').count() == 1, case_name
                        assert page.get_by_test_id("backup-import-preview").count() == 0, case_name
                        msg = page.locator('[role="alert"]').first.inner_text().lower()
                        assert expected_word in msg, (case_name, msg)
                        case_results[case_name] = "PASS"

                # Overflow 0 px em 1280, 360 e 320 px nas 4 telas locais de configuracoes
                nic74_overflow: dict[str, dict[str, int]] = {}
                for route_path in ("/config/perfil", "/config/concursos", "/config/dados", "/config/sistema"):
                    page.goto(f"{base_url}{route_path}", wait_until="networkidle")
                    route_ov: dict[str, int] = {}
                    for width in (1280, 360, 320):
                        page.set_viewport_size({"width": width, "height": 800})
                        page.wait_for_timeout(80)
                        scroll_w = page.evaluate("document.documentElement.scrollWidth")
                        ov = max(0, scroll_w - width)
                        route_ov[str(width)] = ov
                        assert ov == 0, f"Overflow {ov}px em {route_path} ({width}px)"
                    nic74_overflow[route_path] = route_ov

                results["scenarios"]["nic74_error_matrix_and_responsive"] = {
                    "status": "PASS",
                    "errorCases": case_results,
                    "overflowPx": nic74_overflow,
                }
                ctx_nic74_err.close()
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()

    results["consoleErrors"] = console_errors
    results["pageErrors"] = page_errors
    results["externalRequests"] = external_requests

    if console_errors or page_errors or external_requests:
        print(json.dumps(results, indent=2, ensure_ascii=False))
        sys.exit(1)

    print(json.dumps(results, indent=2, ensure_ascii=False))
    return results


if __name__ == "__main__":
    run_suite()
