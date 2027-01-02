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
    protocol_version = "HTTP/1.1"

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


class EphemeralSpaServer(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True
    request_queue_size = 64


def start_ephemeral_server() -> tuple[socketserver.TCPServer, str]:
    if not (DIST_DIR / "index.html").is_file():
        raise FileNotFoundError(f"apps/web/dist/index.html not found at {DIST_DIR}")
    handler = functools.partial(SpaHandler, directory=str(DIST_DIR))
    server = EphemeralSpaServer(("127.0.0.1", 0), handler)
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
    allowed_mock_prefixes: tuple[str, ...] = (),
    ignore_expected_mock_network_errors: bool = False,
) -> None:
    def handle_console(msg: Any) -> None:
        if msg.type != "error":
            return
        text = str(msg.text)
        if ignore_expected_mock_network_errors and "Failed to load resource:" in text:
            if any(token in text for token in ("401", "429", "500", "ERR_CONNECTION_REFUSED", "ERR_FAILED", "ERR_TIMED_OUT", "ERR_INTERNET_DISCONNECTED")):
                return
        console_errors.append(text)

    page.on("console", handle_console)
    page.on("pageerror", lambda err: page_errors.append(str(err)))
    page.on(
        "request",
        lambda req: external_requests.append(req.url)
        if req.url.startswith("http")
        and not req.url.startswith(base_url)
        and not any(req.url.startswith(prefix) for prefix in allowed_mock_prefixes)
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
    page.wait_for_url("**/inicio-guiado/concurso")
    page.get_by_role("button", name="Pular por agora").click()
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
                page.get_by_role("heading", name="Hoje", exact=True).wait_for()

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
                page.locator("main").get_by_text("Receita Federal 2027").wait_for()

                page.get_by_role("button", name="Arquivar").click()
                page.get_by_text("Arquivado", exact=True).wait_for()
                page.get_by_role("button", name="Reativar").click()
                page.get_by_text("Ativo", exact=True).wait_for()

                page.reload(wait_until="networkidle")
                page.locator("main").get_by_text("Receita Federal 2027").wait_for()

                page.get_by_role("link", name="Refazer configuração inicial").click()
                page.wait_for_url("**/inicio-guiado/concurso")
                page.goto(f"{base_url}/config/concursos", wait_until="networkidle")
                page.locator("main").get_by_text("Receita Federal 2027").wait_for()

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

                # 9. NIC-56 (C-06 /config/ia) fluxo feliz: CRUD, mascara, teste conexao, rota + fallback, reload, backup C-08 limpo, WCAG AA e overflow
                mock_openai_base = "https://mock-openai.guara.test/v1"
                mock_ollama_base = "http://127.0.0.1:11434"
                ctx_c06 = browser.new_context(
                    viewport={"width": 1280, "height": 800},
                    accept_downloads=True,
                )
                page = ctx_c06.new_page()
                attach_monitors(
                    page,
                    base_url,
                    console_errors,
                    page_errors,
                    external_requests,
                    allowed_mock_prefixes=(mock_openai_base, mock_ollama_base),
                )

                def handle_happy_openai(route: Any) -> None:
                    req_url = route.request.url
                    if req_url.endswith("/models"):
                        route.fulfill(
                            status=200,
                            content_type="application/json",
                            body=json.dumps({"data": [{"id": "modelo-a"}, {"id": "modelo-b"}]}),
                        )
                    else:
                        route.fulfill(
                            status=200,
                            content_type="application/json",
                            body=json.dumps({"choices": [{"message": {"content": "Resposta simulada"}}]}),
                        )

                page.route(f"{mock_openai_base}/**", handle_happy_openai)
                page.route(
                    f"{mock_ollama_base}/**",
                    lambda route: route.fulfill(
                        status=200,
                        content_type="application/json",
                        body=json.dumps({"models": [{"name": "llama3.2"}]}),
                    ),
                )

                enter_local_mode(page, base_url)
                page.goto(f"{base_url}/config/ia", wait_until="networkidle")
                page.get_by_role("heading", name="IA e provedores").wait_for()
                assert_no_forbidden_copy(page, forbidden_patterns, "c06_initial")

                # Adiciona provedor OpenAI-compatible mockado
                test_secret = "sk-e2e-secret-9999abcd"
                page.get_by_role("button", name="Adicionar provedor").click()
                dlg = page.get_by_role("dialog")
                dlg.wait_for()
                dlg.get_by_label("Tipo de provedor").select_option("openai_compatible")
                dlg.get_by_label("Nome").fill("Provedor Teste")
                dlg.get_by_label("Endereço base (URL)").fill(mock_openai_base)
                dlg.get_by_label("Modelos (separados por vírgula)").fill("modelo-a, modelo-b")
                dlg.get_by_label("Chave API", exact=True).fill(test_secret)
                dlg.get_by_role("button", name="Salvar provedor").click()

                page.get_by_text("Provedor Teste", exact=True).wait_for()
                page.get_by_text("••••abcd", exact=True).wait_for()
                assert test_secret not in page.inner_text("body")
                assert_no_forbidden_copy(page, forbidden_patterns, "c06_after_add")

                # Confirma zero vazamento em localStorage, sessionStorage (sem opt-in) e Dexie
                ls_dump = page.evaluate("JSON.stringify(Object.entries(localStorage))")
                ss_dump = page.evaluate("JSON.stringify(Object.entries(sessionStorage))")
                assert test_secret not in ls_dump
                assert test_secret not in ss_dump
                dexie_ai_dump = page.evaluate(
                    """() => new Promise((resolve, reject) => {
                      const req = indexedDB.open('guara_local_db');
                      req.onerror = () => reject(req.error);
                      req.onsuccess = () => {
                        const db = req.result;
                        const tx = db.transaction('ai_provider_configs', 'readonly');
                        const all = tx.objectStore('ai_provider_configs').getAll();
                        all.onsuccess = () => { db.close(); resolve(JSON.stringify(all.result)); };
                        all.onerror = () => { db.close(); reject(all.error); };
                      };
                    })"""
                )
                assert test_secret not in dexie_ai_dump
                assert "apiKey" not in dexie_ai_dump

                # Testar conexao (aria-live="polite")
                page.get_by_role("button", name="Testar conexão de Provedor Teste").click()
                live_ok = page.get_by_text("Conexão OK")
                live_ok.wait_for()
                assert live_ok.evaluate("el => el.getAttribute('aria-live')") == "polite"

                # Adiciona Ollama local para fallback e configura rota
                page.get_by_role("button", name="Adicionar provedor").click()
                dlg = page.get_by_role("dialog")
                dlg.wait_for()
                dlg.get_by_label("Tipo de provedor").select_option("ollama")
                dlg.get_by_label("Nome").fill("Ollama local")
                dlg.get_by_label("Endereço base (URL)").fill(mock_ollama_base)
                dlg.get_by_label("Modelos (separados por vírgula)").fill("llama3.2")
                dlg.get_by_role("button", name="Salvar provedor").click()
                page.get_by_text("Ollama local", exact=True).wait_for()

                primary_select = page.locator("#route-primary-learn_micro_lesson")
                primary_val = primary_select.evaluate(
                    "sel => Array.from(sel.options).find(o => o.text.includes('Provedor Teste — modelo-a'))?.value || ''"
                )
                assert primary_val, "Opcao primaria de Provedor Teste nao encontrada"
                primary_select.select_option(primary_val)
                page.get_by_text("Rota de IA salva.").wait_for()

                fallback_select = page.locator("#route-fallback-learn_micro_lesson")
                fallback_val = fallback_select.evaluate(
                    "sel => Array.from(sel.options).find(o => o.text.includes('Ollama local — llama3.2'))?.value || ''"
                )
                assert fallback_val, "Opcao fallback Ollama nao encontrada"
                fallback_select.select_option(fallback_val)
                page.get_by_text("Rota de IA salva.").wait_for()

                # Reload confirma persistencia de metadados e rota sem vazar chave
                page.reload(wait_until="networkidle")
                page.get_by_text("Provedor Teste", exact=True).wait_for()
                page.get_by_text("Ollama local", exact=True).wait_for()
                assert page.locator("#route-primary-learn_micro_lesson").input_value() == primary_val
                assert page.locator("#route-fallback-learn_micro_lesson").input_value() == fallback_val
                assert test_secret not in page.evaluate("JSON.stringify(Object.entries(localStorage))")
                assert test_secret not in page.evaluate("JSON.stringify(Object.entries(sessionStorage))")

                # Backup JSON C-08 nao contem segredo nem campos de chave
                page.goto(f"{base_url}/config/dados", wait_until="networkidle")
                with tempfile.TemporaryDirectory() as tmp_dir:
                    with page.expect_download() as dl_c06_backup:
                        page.get_by_role("button", name="Exportar backup JSON").click()
                    dl_path = Path(tmp_dir) / dl_c06_backup.value.suggested_filename
                    dl_c06_backup.value.save_as(str(dl_path))
                    backup_raw = dl_path.read_text(encoding="utf-8")
                    assert test_secret not in backup_raw
                    for forbidden_key in ("apiKey", "token", "secret", "password", "authorization"):
                        assert f'"{forbidden_key}"' not in backup_raw

                # Contraste WCAG AA claro/escuro e overflow 0 px em 1280/360/320
                page.goto(f"{base_url}/config/ia", wait_until="networkidle")
                page.get_by_role("heading", name="IA e provedores").wait_for()
                c06_contrast_light = measure_contrast(page, "h2")
                assert (c06_contrast_light["ratio"] or 0) >= 4.5, c06_contrast_light
                c06_overflow: dict[str, int] = {}
                for width in (1280, 360, 320):
                    page.set_viewport_size({"width": width, "height": 800})
                    page.wait_for_timeout(80)
                    ov = max(0, page.evaluate("document.documentElement.scrollWidth") - width)
                    c06_overflow[str(width)] = ov
                    assert ov == 0, f"Overflow {ov}px em /config/ia ({width}px)"
                page.set_viewport_size({"width": 1280, "height": 800})
                page.get_by_role("button", name="Ativar tema escuro").click()
                page.wait_for_timeout(80)
                c06_contrast_dark = measure_contrast(page, "h2")
                assert (c06_contrast_dark["ratio"] or 0) >= 4.5, c06_contrast_dark

                results["scenarios"]["c06_happy_path"] = {
                    "status": "PASS",
                    "maskedKeyVisible": True,
                    "backupClean": True,
                    "contrastLightH2": c06_contrast_light["ratio"],
                    "contrastDarkH2": c06_contrast_dark["ratio"],
                    "overflowPx": c06_overflow,
                }
                ctx_c06.close()

                # 10. NIC-56 (C-06 /config/ia) matriz de erros: SSRF, Ollama offline, 401 redigido, 429 sem bloqueio, aviso opt-in e confirmacao de remocao
                ctx_c06_err = browser.new_context(viewport={"width": 1280, "height": 800})
                page = ctx_c06_err.new_page()
                attach_monitors(
                    page,
                    base_url,
                    console_errors,
                    page_errors,
                    external_requests,
                    allowed_mock_prefixes=(mock_openai_base, mock_ollama_base),
                    ignore_expected_mock_network_errors=True,
                )

                ssrf_requests_seen: list[str] = []
                page.route(
                    "http://169.254.169.254/**",
                    lambda route: (ssrf_requests_seen.append(route.request.url), route.abort()),
                )
                page.route(
                    "http://192.168.1.10:11434/**",
                    lambda route: (ssrf_requests_seen.append(route.request.url), route.abort()),
                )
                page.route(
                    "http://api.openai.com/**",
                    lambda route: (ssrf_requests_seen.append(route.request.url), route.abort()),
                )
                page.route(f"{mock_ollama_base}/**", lambda route: route.abort("connectionrefused"))

                mock_http_status = {"code": 401}
                err_secret = "sk-err-secret-401xyz"

                def handle_err_openai(route: Any) -> None:
                    code = mock_http_status["code"]
                    route.fulfill(
                        status=code,
                        content_type="application/json",
                        body=json.dumps(
                            {
                                "error": {
                                    "message": f"Falha HTTP {code} com chave {err_secret}",
                                }
                            }
                        ),
                    )

                page.route(f"{mock_openai_base}/**", handle_err_openai)

                enter_local_mode(page, base_url)
                page.goto(f"{base_url}/config/ia", wait_until="networkidle")
                page.get_by_role("heading", name="IA e provedores").wait_for()

                ssrf_cases = [
                    ("metadata_169", "ollama", "http://169.254.169.254"),
                    ("private_192", "ollama", "http://192.168.1.10:11434"),
                    ("http_openai", "openai", "http://api.openai.com/v1"),
                    ("file_scheme", "openai_compatible", "file:///etc/passwd"),
                    ("userinfo_url", "openai", "https://user:pass@api.openai.com/v1"),
                ]

                page.get_by_role("button", name="Adicionar provedor").click()
                dlg = page.get_by_role("dialog")
                dlg.wait_for()
                for case_name, kind_val, bad_url in ssrf_cases:
                    dlg.get_by_label("Tipo de provedor").select_option(kind_val)
                    dlg.get_by_label("Endereço base (URL)").fill(bad_url)
                    dlg.get_by_role("button", name="Salvar provedor").click()
                    page.locator('[role="alert"]').first.wait_for()
                    assert page.locator('[role="alert"]').count() == 1, case_name
                assert ssrf_requests_seen == [], f"SSRF vazou rede: {ssrf_requests_seen}"

                # Corrige para Ollama offline, testa conexao -> 1 alerta claro
                dlg.get_by_label("Tipo de provedor").select_option("ollama")
                dlg.get_by_label("Nome").fill("Ollama Offline")
                dlg.get_by_label("Endereço base (URL)").fill(mock_ollama_base)
                dlg.get_by_label("Modelos (separados por vírgula)").fill("llama3.2")
                dlg.get_by_role("button", name="Salvar provedor").click()
                page.get_by_text("Ollama Offline", exact=True).wait_for()

                page.get_by_role("button", name="Testar conexão de Ollama Offline").click()
                page.locator('[role="alert"]').first.wait_for()
                assert page.locator('[role="alert"]').count() == 1
                assert "ollama local não respondeu" in page.locator('[role="alert"]').first.inner_text().lower()

                # Confirmacao acessivel de remocao (cancelar mantem; confirmar remove)
                page.get_by_role("button", name="Remover Ollama Offline").click()
                confirm_dlg = page.get_by_role("dialog")
                confirm_dlg.wait_for()
                confirm_dlg.get_by_role("button", name="Cancelar").click()
                assert page.get_by_text("Ollama Offline", exact=True).is_visible()

                page.get_by_role("button", name="Remover Ollama Offline").click()
                confirm_dlg = page.get_by_role("dialog")
                confirm_dlg.wait_for()
                confirm_dlg.get_by_role("button", name="Confirmar remoção").click()
                page.wait_for_function(
                    "() => !document.body.innerText.includes('Ollama Offline')"
                )
                assert page.locator('[role="alert"]').count() == 0

                # Adiciona provedor OpenAI-compatible com opt-in de sessao (verifica aviso XSS/extensoes)
                page.get_by_role("button", name="Adicionar provedor").click()
                dlg = page.get_by_role("dialog")
                dlg.wait_for()
                dlg.get_by_label("Tipo de provedor").select_option("openai_compatible")
                dlg.get_by_label("Nome").fill("Provedor Erro")
                dlg.get_by_label("Endereço base (URL)").fill(mock_openai_base)
                dlg.get_by_label("Modelos (separados por vírgula)").fill("modelo-a")
                dlg.get_by_label("Chave API", exact=True).fill(err_secret)
                dlg.get_by_role("checkbox", name="Lembrar chave nesta sessão do navegador (sobrevive ao recarregar esta aba).").check()
                assert "extensões" in dlg.inner_text().lower()
                dlg.get_by_role("button", name="Salvar provedor").click()
                page.get_by_text("Provedor Erro", exact=True).wait_for()
                assert err_secret not in page.evaluate("JSON.stringify(Object.entries(localStorage))")

                # 401 -> exatamente 1 alerta redigido (sem segredo em texto claro)
                mock_http_status["code"] = 401
                page.get_by_role("button", name="Testar conexão de Provedor Erro").click()
                page.wait_for_function(
                    "() => document.querySelectorAll('[role=\"alert\"]').length === 1 && document.querySelector('[role=\"alert\"]').textContent.toLowerCase().includes('chave api')"
                )
                err_text_401 = page.locator('[role="alert"]').first.inner_text()
                assert err_secret not in err_text_401

                # 429 -> exatamente 1 alerta de limite sem bloquear navegacao offline
                mock_http_status["code"] = 429
                page.get_by_role("button", name="Testar conexão de Provedor Erro").click()
                page.wait_for_function(
                    "() => document.querySelectorAll('[role=\"alert\"]').length === 1 && document.querySelector('[role=\"alert\"]').textContent.toLowerCase().includes('limite de requisições')"
                )

                # Verifica que remover tambem limpa segredo opt-in da sessionStorage
                page.get_by_role("button", name="Remover Provedor Erro").click()
                confirm_dlg = page.get_by_role("dialog")
                confirm_dlg.wait_for()
                confirm_dlg.get_by_role("button", name="Confirmar remoção").click()
                page.wait_for_function(
                    "() => !document.body.innerText.includes('Provedor Erro')"
                )
                assert err_secret not in page.evaluate("JSON.stringify(Object.entries(sessionStorage))")

                # Verifica que navegacao offline continua livre para /hoje
                page.get_by_role("link", name="Hoje").first.click()
                page.wait_for_url("**/hoje")
                page.get_by_role("heading", name="Hoje", exact=True).wait_for()

                assert_no_forbidden_copy(page, forbidden_patterns, "c06_error_matrix_end")
                results["scenarios"]["c06_error_matrix"] = {
                    "status": "PASS",
                    "ssrfCasesBlocked": [case[0] for case in ssrf_cases],
                    "ollamaOfflineHandled": True,
                    "http401Redacted": True,
                    "http429NonBlocking": True,
                    "optInWarningShown": True,
                    "deleteConfirmationVerified": True,
                }
                ctx_c06_err.close()

                # 11. NIC-57 (T-15..T-17) fluxo feliz completo, tela cheia, contraste, overflow, persistencia e compatibilidade C-08
                ctx_nic57_happy = browser.new_context(
                    viewport={"width": 1280, "height": 800},
                    accept_downloads=True,
                )
                page = ctx_nic57_happy.new_page()
                attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                page.goto(f"{base_url}/", wait_until="networkidle")
                page.wait_for_url("**/acesso")
                page.get_by_role("button", name="Continuar sem conta no modo local").click()
                page.wait_for_url("**/inicio-guiado/concurso")
                page.get_by_role("heading", name="Qual concurso você vai encarar?").wait_for()

                assert page.locator("aside").count() == 0, "T-15 nao pode exibir sidebar"
                assert page.locator("header").count() == 0, "T-15 nao pode exibir header"
                assert page.get_by_role("progressbar").get_attribute("aria-valuenow") == "1"
                assert page.get_by_role("progressbar").get_attribute("aria-valuemax") == "3"
                assert page.locator(".guara-tactile-primary").count() == 1
                mascot_alt = page.locator("img[alt*='Lobo-guará']").get_attribute("alt") or ""
                assert 0 < len(mascot_alt) <= 125, mascot_alt
                assert_no_forbidden_copy(page, forbidden_patterns, "t15_concurso")

                t15_contrast_light = measure_contrast(page, "h1")
                assert (t15_contrast_light["ratio"] or 0) >= 4.5, t15_contrast_light
                page.get_by_role("button", name="Ativar tema escuro").click()
                page.wait_for_timeout(80)
                t15_contrast_dark = measure_contrast(page, "h1")
                assert (t15_contrast_dark["ratio"] or 0) >= 4.5, t15_contrast_dark
                page.get_by_role("button", name="Ativar tema claro").click()
                page.wait_for_timeout(80)

                onboarding_overflow: dict[str, dict[str, int]] = {}
                t15_ov: dict[str, int] = {}
                for width in (1280, 360, 320):
                    page.set_viewport_size({"width": width, "height": 800})
                    page.wait_for_timeout(80)
                    ov = max(0, page.evaluate("document.documentElement.scrollWidth") - width)
                    t15_ov[str(width)] = ov
                    assert ov == 0, f"Overflow {ov}px em T-15 ({width}px)"
                onboarding_overflow["/inicio-guiado/concurso"] = t15_ov
                page.set_viewport_size({"width": 1280, "height": 800})

                page.get_by_role("button", name=re.compile("Tribunais", re.IGNORECASE)).click()
                page.get_by_role("button", name="Continuar para rotina").click()

                page.wait_for_url("**/inicio-guiado/rotina")
                page.get_by_role("heading", name="Qual é sua meta e rotina?").wait_for()
                assert page.locator("aside").count() == 0, "T-16 nao pode exibir sidebar"
                assert page.locator("header").count() == 0, "T-16 nao pode exibir header"
                assert page.get_by_role("progressbar").get_attribute("aria-valuenow") == "2"
                assert page.locator(".guara-tactile-primary").count() == 1
                assert_no_forbidden_copy(page, forbidden_patterns, "t16_rotina")

                t16_ov: dict[str, int] = {}
                for width in (1280, 360, 320):
                    page.set_viewport_size({"width": width, "height": 800})
                    page.wait_for_timeout(80)
                    ov = max(0, page.evaluate("document.documentElement.scrollWidth") - width)
                    t16_ov[str(width)] = ov
                    assert ov == 0, f"Overflow {ov}px em T-16 ({width}px)"
                onboarding_overflow["/inicio-guiado/rotina"] = t16_ov
                page.set_viewport_size({"width": 1280, "height": 800})

                page.get_by_role("button", name="2h", exact=True).click()
                assert page.get_by_label("Meta diária em minutos").input_value() == "120"
                page.get_by_label("Nota de corte opcional (0 a 100)").fill("75")
                page.get_by_role("button", name="Continuar para modo de uso").click()

                page.wait_for_url("**/inicio-guiado/modo")
                page.get_by_role("heading", name="Como prefere começar?").wait_for()
                assert page.locator("aside").count() == 0, "T-17 nao pode exibir sidebar"
                assert page.locator("header").count() == 0, "T-17 nao pode exibir header"
                assert page.get_by_role("progressbar").get_attribute("aria-valuenow") == "3"
                assert page.locator(".guara-tactile-primary").count() == 1
                assert_no_forbidden_copy(page, forbidden_patterns, "t17_modo")
                assert "Tribunais" in page.inner_text("main")
                assert "2h por dia (120 min)" in page.inner_text("main")

                t17_ov: dict[str, int] = {}
                for width in (1280, 360, 320):
                    page.set_viewport_size({"width": width, "height": 800})
                    page.wait_for_timeout(80)
                    ov = max(0, page.evaluate("document.documentElement.scrollWidth") - width)
                    t17_ov[str(width)] = ov
                    assert ov == 0, f"Overflow {ov}px em T-17 ({width}px)"
                onboarding_overflow["/inicio-guiado/modo"] = t17_ov
                page.set_viewport_size({"width": 1280, "height": 800})

                page.get_by_role("button", name="Começar 100% local agora").click()
                page.wait_for_url("**/hoje")
                page.get_by_role("heading", name="Hoje", exact=True).wait_for()

                snapshot_db = page.evaluate(
                    """() => new Promise((resolve, reject) => {
                      const req = indexedDB.open('guara_local_db');
                      req.onerror = () => reject(req.error);
                      req.onsuccess = () => {
                        const db = req.result;
                        const names = ['exam_profiles', 'subjects', 'topics', 'exam_topic_links', 'app_settings', 'questions', 'schema_migrations'];
                        const tx = db.transaction(names, 'readonly');
                        const out = { version: db.version };
                        let pending = names.length;
                        for (const name of names) {
                          const all = tx.objectStore(name).getAll();
                          all.onsuccess = () => {
                            out[name] = all.result;
                            pending -= 1;
                            if (pending === 0) { db.close(); resolve(out); }
                          };
                          all.onerror = () => { db.close(); reject(all.error); };
                        }
                      };
                    })"""
                )
                assert snapshot_db["version"] == 140, snapshot_db["version"]
                migration_versions = sorted(m["version"] for m in snapshot_db["schema_migrations"])
                assert migration_versions == [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14], migration_versions
                assert len(snapshot_db["exam_profiles"]) == 1
                assert snapshot_db["exam_profiles"][0]["name"] == "Tribunais"
                assert "starterTemplateId" not in snapshot_db["exam_profiles"][0]
                assert len(snapshot_db["subjects"]) == 5
                assert len(snapshot_db["topics"]) == 15
                assert len(snapshot_db["exam_topic_links"]) == 15
                for link in snapshot_db["exam_topic_links"]:
                    assert link["accountId"] == "local"
                    assert link["milestones"] == {
                        "theory": False,
                        "questions": False,
                        "review1": False,
                        "review2": False,
                        "review3": False,
                    }

                settings_map = {item["key"]: item["value"] for item in snapshot_db["app_settings"]}
                ob_status = json.loads(settings_map["onboarding_status"])
                routine_saved = json.loads(settings_map["study_routine"])
                assert ob_status["completed"] is True
                assert ob_status["skipped"] is False
                assert ob_status["activeExamProfileId"] == snapshot_db["exam_profiles"][0]["id"]
                assert routine_saved["dailyMinutes"] == 120
                assert routine_saved["studyDays"] == [1, 2, 3, 4, 5]
                assert routine_saved["cutoffScore"] == 75

                # Sidebar mostra Tribunais selecionado e reload mantem estado
                page.wait_for_function(
                    "() => Array.from(document.querySelector('#guara-exam-selector')?.selectedOptions || []).some(o => o.text === 'Tribunais')"
                )
                page.reload(wait_until="networkidle")
                page.get_by_role("heading", name="Hoje", exact=True).wait_for()
                page.wait_for_function(
                    "() => Array.from(document.querySelector('#guara-exam-selector')?.selectedOptions || []).some(o => o.text === 'Tribunais')"
                )
                page.goto(f"{base_url}/", wait_until="networkidle")
                page.wait_for_url("**/hoje")

                # Backup C-08 continua valido com exam_profile criado pelo onboarding
                page.goto(f"{base_url}/config/dados", wait_until="networkidle")
                with tempfile.TemporaryDirectory() as tmp_dir:
                    with page.expect_download() as dl_ob_backup:
                        page.get_by_role("button", name="Exportar backup JSON").click()
                    ob_backup_path = Path(tmp_dir) / dl_ob_backup.value.suggested_filename
                    dl_ob_backup.value.save_as(str(ob_backup_path))
                    page.get_by_label("Selecionar arquivo de backup JSON").set_input_files(str(ob_backup_path))
                    page.get_by_test_id("backup-import-preview").wait_for()
                    assert page.get_by_test_id("preview-exams-new").inner_text() == "0"
                    assert int(page.get_by_test_id("preview-exams-dup").inner_text()) == 1

                results["scenarios"]["nic57_onboarding_happy_path"] = {
                    "status": "PASS",
                    "dexieVersion": snapshot_db["version"],
                    "subjectsCount": len(snapshot_db["subjects"]),
                    "topicsCount": len(snapshot_db["topics"]),
                    "linksCount": len(snapshot_db["exam_topic_links"]),
                    "contrastLightH1": t15_contrast_light["ratio"],
                    "contrastDarkH1": t15_contrast_dark["ratio"],
                    "overflowPx": onboarding_overflow,
                    "backupCompatible": True,
                }
                ctx_nic57_happy.close()

                # 12. NIC-57 Pular por agora, Configurar IA agora -> C-06 e refazer via C-03 sem duplicar
                ctx_nic57_flows = browser.new_context(viewport={"width": 1280, "height": 800})
                page = ctx_nic57_flows.new_page()
                attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                page.goto(f"{base_url}/", wait_until="networkidle")
                page.wait_for_url("**/acesso")
                page.get_by_role("button", name="Continuar sem conta no modo local").click()
                page.wait_for_url("**/inicio-guiado/concurso")
                page.get_by_role("button", name="Pular por agora").click()
                page.wait_for_url("**/hoje")

                skipped_status = page.evaluate(
                    """() => new Promise((resolve, reject) => {
                      const req = indexedDB.open('guara_local_db');
                      req.onerror = () => reject(req.error);
                      req.onsuccess = () => {
                        const db = req.result;
                        const tx = db.transaction('app_settings', 'readonly');
                        const all = tx.objectStore('app_settings').getAll();
                        all.onsuccess = () => {
                          db.close();
                          const found = all.result.find(i => i.key === 'onboarding_status');
                          resolve(found ? JSON.parse(found.value) : null);
                        };
                        all.onerror = () => { db.close(); reject(all.error); };
                      };
                    })"""
                )
                assert skipped_status and skipped_status["skipped"] is True, skipped_status
                page.goto(f"{base_url}/", wait_until="networkidle")
                page.wait_for_url("**/hoje")

                # Refazer via C-03 -> Configurar IA agora -> /config/ia (C-06)
                page.goto(f"{base_url}/config/concursos", wait_until="networkidle")
                page.get_by_role("link", name="Refazer configuração inicial").click()
                page.wait_for_url("**/inicio-guiado/concurso")
                page.get_by_role("button", name=re.compile("Tribunais", re.IGNORECASE)).click()
                page.get_by_role("button", name="Continuar para rotina").click()
                page.wait_for_url("**/inicio-guiado/rotina")
                page.get_by_role("button", name="Continuar para modo de uso").click()
                page.wait_for_url("**/inicio-guiado/modo")
                page.get_by_role("button", name="Configurar IA agora").click()
                page.wait_for_url("**/config/ia")
                page.get_by_role("heading", name="IA e provedores").wait_for()

                # Marca 1 marco de progresso e refaz onboarding com mesmo template -> zero duplicacao e marco preservado
                before_redo = page.evaluate(
                    """() => new Promise((resolve, reject) => {
                      const req = indexedDB.open('guara_local_db');
                      req.onerror = () => reject(req.error);
                      req.onsuccess = () => {
                        const db = req.result;
                        const tx = db.transaction(['exam_profiles', 'subjects', 'topics', 'exam_topic_links'], 'readwrite');
                        const linksStore = tx.objectStore('exam_topic_links');
                        const allLinks = linksStore.getAll();
                        allLinks.onsuccess = () => {
                          const target = allLinks.result[0];
                          target.milestones = { ...target.milestones, theory: true };
                          linksStore.put(target);
                          const out = { markedId: target.id, links: allLinks.result.length };
                          let pending = 3;
                          for (const name of ['exam_profiles', 'subjects', 'topics']) {
                            const cReq = tx.objectStore(name).count();
                            cReq.onsuccess = () => {
                              out[name] = cReq.result;
                              pending -= 1;
                              if (pending === 0) { db.close(); resolve(out); }
                            };
                          }
                        };
                      };
                    })"""
                )

                page.goto(f"{base_url}/config/concursos", wait_until="networkidle")
                page.get_by_role("link", name="Refazer configuração inicial").click()
                page.wait_for_url("**/inicio-guiado/concurso")
                page.get_by_role("button", name=re.compile("Tribunais", re.IGNORECASE)).click()
                page.get_by_role("button", name="Continuar para rotina").click()
                page.wait_for_url("**/inicio-guiado/rotina")
                page.get_by_role("button", name="4h", exact=True).click()
                page.get_by_label("Nota de corte opcional (0 a 100)").fill("80")
                page.get_by_role("button", name="Continuar para modo de uso").click()
                page.wait_for_url("**/inicio-guiado/modo")
                page.get_by_role("button", name="Começar 100% local agora").click()
                page.wait_for_url("**/hoje")

                after_redo = page.evaluate(
                    """(markedId) => new Promise((resolve, reject) => {
                      const req = indexedDB.open('guara_local_db');
                      req.onerror = () => reject(req.error);
                      req.onsuccess = () => {
                        const db = req.result;
                        const tx = db.transaction(['exam_profiles', 'subjects', 'topics', 'exam_topic_links', 'app_settings'], 'readonly');
                        const out = {};
                        let pending = 5;
                        for (const name of ['exam_profiles', 'subjects', 'topics', 'exam_topic_links', 'app_settings']) {
                          const all = tx.objectStore(name).getAll();
                          all.onsuccess = () => {
                            if (name === 'exam_topic_links') {
                              out.links = all.result.length;
                              const found = all.result.find(l => l.id === markedId);
                              out.preservedTheory = found ? found.milestones.theory : false;
                            } else if (name === 'app_settings') {
                              const r = all.result.find(s => s.key === 'study_routine');
                              out.routine = r ? JSON.parse(r.value) : null;
                            } else {
                              out[name] = all.result.length;
                            }
                            pending -= 1;
                            if (pending === 0) { db.close(); resolve(out); }
                          };
                        }
                      };
                    })""",
                    before_redo["markedId"],
                )
                assert after_redo["exam_profiles"] == before_redo["exam_profiles"]
                assert after_redo["subjects"] == before_redo["subjects"]
                assert after_redo["topics"] == before_redo["topics"]
                assert after_redo["links"] == before_redo["links"]
                assert after_redo["preservedTheory"] is True
                assert after_redo["routine"]["dailyMinutes"] == 240
                assert after_redo["routine"]["cutoffScore"] == 80

                results["scenarios"]["nic57_skip_ai_link_and_redo_idempotency"] = {
                    "status": "PASS",
                    "skipPersisted": True,
                    "aiLinkOpensC06": True,
                    "countsPreserved": True,
                    "milestonePreserved": True,
                }
                ctx_nic57_flows.close()

                # 13. NIC-57 matriz de erros em T-15 e T-16 (sem gravar dados corrompidos)
                ctx_nic57_err = browser.new_context(viewport={"width": 1280, "height": 800})
                page = ctx_nic57_err.new_page()
                attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                page.goto(f"{base_url}/", wait_until="networkidle")
                page.wait_for_url("**/acesso")
                page.get_by_role("button", name="Continuar sem conta no modo local").click()
                page.wait_for_url("**/inicio-guiado/concurso")

                page.get_by_role("button", name="Criar concurso próprio").click()
                custom_name = page.get_by_label("Nome do concurso")
                exam_date = page.get_by_label("Data prevista da prova (opcional)")

                t15_errors: dict[str, str] = {}
                for case_name, bad_name, bad_date in (
                    ("empty_name", "", ""),
                    ("whitespace_name", "   ", ""),
                    ("name_over_100", "A" * 101, ""),
                    ("invalid_date", "Concurso Teste", "2027-02-31"),
                ):
                    custom_name.fill(bad_name)
                    exam_date.fill(bad_date)
                    page.get_by_role("button", name="Continuar para rotina").click()
                    assert "/inicio-guiado/concurso" in page.url, case_name
                    assert page.locator('[role="alert"]').count() == 1, case_name
                    assert_no_forbidden_copy(page, forbidden_patterns, f"t15_err_{case_name}")
                    t15_errors[case_name] = "PASS"

                custom_name.fill("Concurso Válido")
                exam_date.fill("")
                page.get_by_role("button", name="Continuar para rotina").click()
                page.wait_for_url("**/inicio-guiado/rotina")

                minutes_input = page.get_by_label("Meta diária em minutos")
                cutoff_input = page.get_by_label("Nota de corte opcional (0 a 100)")
                t16_errors: dict[str, str] = {}

                for case_name, bad_minutes in (
                    ("minutes_29", "29"),
                    ("minutes_0", "0"),
                    ("minutes_neg_10", "-10"),
                    ("minutes_721", "721"),
                    ("minutes_999", "999"),
                ):
                    minutes_input.fill(bad_minutes)
                    page.get_by_role("button", name="Continuar para modo de uso").click()
                    assert "/inicio-guiado/rotina" in page.url, case_name
                    assert page.locator('[role="alert"]').count() == 1, case_name
                    t16_errors[case_name] = "PASS"

                minutes_input.fill("120")
                for day_label in ("Seg", "Ter", "Qua", "Qui", "Sex"):
                    page.get_by_role("button", name=day_label, exact=True).click()
                page.get_by_role("button", name="Continuar para modo de uso").click()
                assert "/inicio-guiado/rotina" in page.url
                assert page.locator('[role="alert"]').count() == 1
                t16_errors["empty_study_days"] = "PASS"

                page.get_by_role("button", name="Seg", exact=True).click()
                for case_name, bad_cutoff in (
                    ("cutoff_neg_1", "-1"),
                    ("cutoff_101", "101"),
                    ("cutoff_150", "150"),
                ):
                    cutoff_input.fill(bad_cutoff)
                    page.get_by_role("button", name="Continuar para modo de uso").click()
                    assert "/inicio-guiado/rotina" in page.url, case_name
                    assert page.locator('[role="alert"]').count() == 1, case_name
                    t16_errors[case_name] = "PASS"

                err_db_counts = page.evaluate(
                    """() => new Promise((resolve, reject) => {
                      const req = indexedDB.open('guara_local_db');
                      req.onerror = () => reject(req.error);
                      req.onsuccess = () => {
                        const db = req.result;
                        const names = ['exam_profiles', 'subjects', 'topics', 'exam_topic_links', 'app_settings'];
                        const tx = db.transaction(names, 'readonly');
                        const out = {};
                        let pending = names.length;
                        for (const name of names) {
                          const all = tx.objectStore(name).getAll();
                          all.onsuccess = () => {
                            out[name] = name === 'app_settings'
                              ? all.result.filter(s => s.key === 'study_routine').length
                              : all.result.length;
                            pending -= 1;
                            if (pending === 0) { db.close(); resolve(out); }
                          };
                        }
                      };
                    })"""
                )
                assert all(count == 0 for count in err_db_counts.values()), err_db_counts

                results["scenarios"]["nic57_error_matrix"] = {
                    "status": "PASS",
                    "t15Errors": t15_errors,
                    "t16Errors": t16_errors,
                    "corruptRecordsPersisted": err_db_counts,
                }
                ctx_nic57_err.close()

                # NIC-58: Fluxo feliz multi-concurso, tópicos compartilhados e Master-Detail (T-33..T-35)
                ctx_nic58 = browser.new_context(viewport={"width": 1280, "height": 800})
                page = ctx_nic58.new_page()
                attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                enter_local_mode(page, base_url)
                page.goto(f"{base_url}/edital", wait_until="networkidle")
                page.get_by_role("heading", name="Edital").wait_for()
                assert_no_forbidden_copy(page, forbidden_patterns, "t33_empty")

                # Cria concurso TRF
                page.get_by_role("button", name="Criar primeiro concurso").click()
                page.get_by_label("Nome do concurso").fill("TRF")
                page.get_by_label("Banca (opcional)").fill("FCC")
                page.get_by_label("Data da prova (opcional)").fill("2027-06-15")
                page.get_by_label("Nota de corte (0 a 100)").fill("75")
                page.get_by_role("button", name="Salvar concurso").click()
                page.get_by_role("button", name="Novo concurso").wait_for()

                # Cria concurso TSE
                page.get_by_role("button", name="Novo concurso").click()
                page.get_by_label("Nome do concurso").fill("TSE")
                page.get_by_label("Banca (opcional)").fill("Cebraspe")
                page.get_by_label("Nota de corte (0 a 100)").fill("72")
                page.get_by_role("button", name="Cebraspe (Certo/Errado)").click()
                page.get_by_role("button", name="Salvar concurso").click()
                page.wait_for_timeout(150)

                exam_selector = page.get_by_label("Selecionar concurso ativo")
                options_data = exam_selector.evaluate(
                    "el => Array.from(el.options).map(o => ({ value: o.value, label: o.text }))"
                )
                trf_id = next(o["value"] for o in options_data if o["label"] == "TRF")
                tse_id = next(o["value"] for o in options_data if o["label"] == "TSE")

                # Adiciona tópico em TRF (peso Alta)
                exam_selector.select_option(trf_id)
                page.wait_for_timeout(100)
                page.get_by_role("button", name="Novo tópico").click()
                dlg = page.get_by_role("dialog")
                dlg.get_by_label("Matéria", exact=True).fill("Direito Administrativo")
                dlg.get_by_label("Nome do tópico", exact=True).fill("Atos Administrativos")
                dlg.get_by_role("button", name="Alta", exact=True).click()
                dlg.get_by_role("button", name="Salvar tópico").click()
                page.get_by_test_id("edital-master-detail").wait_for()

                # Adiciona mesmo tópico em TSE (peso Baixa)
                exam_selector.select_option(tse_id)
                page.wait_for_timeout(100)
                page.get_by_role("button", name="Novo tópico").click()
                dlg = page.get_by_role("dialog")
                dlg.get_by_label("Matéria", exact=True).fill("Direito Administrativo")
                dlg.get_by_label("Nome do tópico", exact=True).fill("Atos Administrativos")
                dlg.get_by_role("button", name="Baixa", exact=True).click()
                dlg.get_by_role("button", name="Salvar tópico").click()
                page.get_by_text("Compartilhado com 2 concursos").first.wait_for()

                # Alterna para TRF, marca Teoria e Questões -> 40%
                exam_selector.select_option(trf_id)
                page.wait_for_timeout(100)
                page.get_by_text("Compartilhado com 2 concursos").first.wait_for()
                page.get_by_label("Teoria — Atos Administrativos").check()
                page.get_by_label("Questões — Atos Administrativos").check()
                page.wait_for_function(
                    "() => document.querySelector('[data-testid=\"subject-detail-panel\"]')?.textContent?.includes('40%')"
                )
                assert_no_forbidden_copy(page, forbidden_patterns, "t33_trf_40")

                # Desktop 1280x800: 2 colunas visíveis, zero caixas aninhadas e 0px overflow
                desktop_metrics = page.evaluate(
                    """() => {
                      const grid = document.querySelector('[data-testid="edital-master-detail"]');
                      const cols = grid ? getComputedStyle(grid).gridTemplateColumns.trim().split(/\\s+/).length : 0;
                      const nestedBoxes = grid ? grid.querySelectorAll('li [data-slot="card"], li article').length : -1;
                      return {
                        columns: cols,
                        nestedBoxes,
                        overflowPx: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
                      };
                    }"""
                )
                assert desktop_metrics["columns"] == 2, desktop_metrics
                assert desktop_metrics["nestedBoxes"] == 0, desktop_metrics
                assert desktop_metrics["overflowPx"] == 0, desktop_metrics

                # Alterna na Sidebar para TSE -> confirma 40% sincronizado e peso Baixa preservado
                exam_selector.select_option(tse_id)
                page.wait_for_function(
                    "() => document.querySelector('[data-testid=\"subject-detail-panel\"]')?.textContent?.includes('40%')"
                )
                tse_weight_value = page.get_by_label("Peso de Atos Administrativos").input_value()
                assert tse_weight_value == "low", tse_weight_value

                # Abre T-35 em TSE, desacopla e marca Rev. 1 -> TSE = 60%
                page.get_by_role("link", name="Atos Administrativos").click()
                page.wait_for_url("**/edital/topico/**")
                page.get_by_test_id("topic-detail-progress").wait_for()
                assert page.get_by_test_id("topic-detail-progress").inner_text().strip() == "40%"
                page.get_by_role("button", name="Desacoplar tópico neste concurso").click()
                page.get_by_text("Desacoplado").first.wait_for()
                page.get_by_label("Rev. 1 — Atos Administrativos").check()
                page.wait_for_function(
                    "() => document.querySelector('[data-testid=\"topic-detail-progress\"]')?.textContent?.trim() === '60%'"
                )
                assert_no_forbidden_copy(page, forbidden_patterns, "t35_tse_60")

                # Volta para /edital e confirma TRF = 40% e peso Alta preservados
                page.goto(f"{base_url}/edital", wait_until="networkidle")
                exam_selector = page.get_by_label("Selecionar concurso ativo")
                exam_selector.select_option(trf_id)
                page.wait_for_function(
                    "() => document.querySelector('[data-testid=\"subject-detail-panel\"]')?.textContent?.includes('40%')"
                )
                trf_weight_value = page.get_by_label("Peso de Atos Administrativos").input_value()
                assert trf_weight_value == "high", trf_weight_value
                trf_rev1_checked = page.get_by_label("Rev. 1 — Atos Administrativos").is_checked()
                assert trf_rev1_checked is False

                # Mobile 360x800 e 320x800: T-33 -> T-34 -> T-35 com 0px overflow
                mobile_overflow: dict[str, int] = {}
                for vp_width, vp_label in ((360, "360x800"), (320, "320x800")):
                    page.set_viewport_size({"width": vp_width, "height": 800})
                    page.goto(f"{base_url}/edital", wait_until="networkidle")
                    page.get_by_test_id("edital-mobile-subjects").wait_for()
                    ov_t33 = page.evaluate(
                        "() => Math.max(0, document.documentElement.scrollWidth - window.innerWidth)"
                    )
                    assert ov_t33 == 0, f"T-33 overflow {vp_label}: {ov_t33}"
                    page.get_by_test_id("edital-mobile-subjects").get_by_role("link", name=re.compile("Direito Administrativo")).click()
                    page.wait_for_url("**/edital/materia/**")
                    page.get_by_role("link", name="Voltar para Edital").wait_for()
                    ov_t34 = page.evaluate(
                        "() => Math.max(0, document.documentElement.scrollWidth - window.innerWidth)"
                    )
                    assert ov_t34 == 0, f"T-34 overflow {vp_label}: {ov_t34}"
                    page.get_by_role("link", name="Atos Administrativos").click()
                    page.wait_for_url("**/edital/topico/**")
                    page.get_by_test_id("topic-detail-progress").wait_for()
                    ov_t35 = page.evaluate(
                        "() => Math.max(0, document.documentElement.scrollWidth - window.innerWidth)"
                    )
                    assert ov_t35 == 0, f"T-35 overflow {vp_label}: {ov_t35}"
                    mobile_overflow[vp_label] = max(ov_t33, ov_t34, ov_t35)

                results["scenarios"]["nic58_happy_master_detail"] = {
                    "status": "PASS",
                    "desktopMetrics": desktop_metrics,
                    "mobileOverflowPx": mobile_overflow,
                    "syncedTseAfterTrf": "40%",
                    "decoupledTseAfterRev1": "60%",
                    "preservedTrfAfterDecouple": "40%",
                }
                ctx_nic58.close()

                # NIC-58: Matriz de erros de UI + rotas inexistentes
                ctx_nic58_err = browser.new_context(viewport={"width": 1280, "height": 800})
                page = ctx_nic58_err.new_page()
                attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                enter_local_mode(page, base_url)
                page.goto(f"{base_url}/edital", wait_until="networkidle")
                page.get_by_role("heading", name="Edital").wait_for()

                exam_errors: dict[str, str] = {}
                page.get_by_role("button", name="Criar primeiro concurso").click()
                for case_name, e_name, e_date, e_cutoff in (
                    ("empty_name", "", "", ""),
                    ("whitespace_name", "   ", "", ""),
                    ("name_over_120", "A" * 121, "", ""),
                    ("invalid_date", "TRF", "2027-02-31", ""),
                    ("cutoff_neg_1", "TRF", "", "-1"),
                    ("cutoff_101", "TRF", "", "101"),
                ):
                    page.get_by_label("Nome do concurso").fill(e_name)
                    page.get_by_label("Data da prova (opcional)").fill(e_date)
                    page.get_by_label("Nota de corte (0 a 100)").fill(e_cutoff)
                    page.get_by_role("button", name="Salvar concurso").click()
                    assert page.locator('[role="alert"]').count() == 1, case_name
                    exam_errors[case_name] = "PASS"

                # Salva concurso válido para testar duplicidade e erros de matéria/tópico
                page.get_by_label("Nome do concurso").fill("TRF")
                page.get_by_label("Data da prova (opcional)").fill("2027-06-15")
                page.get_by_label("Nota de corte (0 a 100)").fill("75")
                page.get_by_role("button", name="Salvar concurso").click()
                page.get_by_role("button", name="Novo concurso").wait_for()

                page.get_by_role("button", name="Novo concurso").click()
                page.get_by_label("Nome do concurso").fill("trf")
                page.get_by_role("button", name="Salvar concurso").click()
                page.locator('[role="alert"]').first.wait_for()
                assert page.locator('[role="alert"]').count() == 1, "duplicate_exam"
                exam_errors["duplicate_exam"] = "PASS"
                page.get_by_role("button", name="Cancelar").click()

                # Matéria inválida e duplicidade
                subject_errors: dict[str, str] = {}
                page.get_by_role("button", name="Nova matéria").click()
                for case_name, s_name in (("empty_subject", ""), ("subject_over_120", "M" * 121)):
                    page.get_by_label("Nome da matéria").fill(s_name)
                    page.get_by_role("button", name="Salvar matéria").click()
                    page.locator('[role="alert"]').first.wait_for()
                    assert page.locator('[role="alert"]').count() == 1, case_name
                    subject_errors[case_name] = "PASS"
                page.get_by_label("Nome da matéria").fill("Direito Administrativo")
                page.get_by_role("button", name="Salvar matéria").click()
                page.get_by_test_id("edital-master-detail").wait_for()

                page.get_by_role("button", name="Nova matéria").click()
                page.get_by_label("Nome da matéria").fill("direito administrativo")
                page.get_by_role("button", name="Salvar matéria").click()
                page.locator('[role="alert"]').first.wait_for()
                assert page.locator('[role="alert"]').count() == 1, "duplicate_subject"
                subject_errors["duplicate_subject"] = "PASS"
                page.get_by_role("button", name="Cancelar").click()

                # Tópico inválido e duplicidade
                topic_errors: dict[str, str] = {}
                page.get_by_role("button", name="Novo tópico").click()
                dlg = page.get_by_role("dialog")
                for case_name, t_subj, t_name in (
                    ("empty_topic_subject", "", "Atos"),
                    ("empty_topic_name", "Direito Administrativo", ""),
                    ("topic_over_120", "Direito Administrativo", "T" * 121),
                ):
                    dlg.get_by_label("Matéria", exact=True).fill(t_subj)
                    dlg.get_by_label("Nome do tópico", exact=True).fill(t_name)
                    dlg.get_by_role("button", name="Salvar tópico").click()
                    page.locator('[role="alert"]').first.wait_for()
                    assert page.locator('[role="alert"]').count() == 1, case_name
                    topic_errors[case_name] = "PASS"
                dlg.get_by_label("Matéria", exact=True).fill("Direito Administrativo")
                dlg.get_by_label("Nome do tópico", exact=True).fill("Atos Administrativos")
                dlg.get_by_role("button", name="Salvar tópico").click()
                page.get_by_role("link", name="Atos Administrativos").wait_for()

                page.get_by_role("button", name="Novo tópico").click()
                dlg = page.get_by_role("dialog")
                dlg.get_by_label("Matéria", exact=True).fill("Direito Administrativo")
                dlg.get_by_label("Nome do tópico", exact=True).fill("atos administrativos")
                dlg.get_by_role("button", name="Salvar tópico").click()
                page.locator('[role="alert"]').first.wait_for()
                assert page.locator('[role="alert"]').count() == 1, "duplicate_topic"
                topic_errors["duplicate_topic"] = "PASS"
                dlg.get_by_role("button", name="Cancelar").click()

                nic58_db_counts = page.evaluate(
                    """() => new Promise((resolve, reject) => {
                      const req = indexedDB.open('guara_local_db');
                      req.onerror = () => reject(req.error);
                      req.onsuccess = () => {
                        const db = req.result;
                        const names = ['exam_profiles', 'subjects', 'topics', 'exam_topic_links'];
                        const tx = db.transaction(names, 'readonly');
                        const out = { version: db.version };
                        let pending = names.length;
                        for (const name of names) {
                          const all = tx.objectStore(name).getAll();
                          all.onsuccess = () => {
                            out[name] = all.result.length;
                            pending -= 1;
                            if (pending === 0) { db.close(); resolve(out); }
                          };
                        }
                      };
                    })"""
                )
                assert nic58_db_counts["version"] == 140, nic58_db_counts
                assert nic58_db_counts["exam_profiles"] == 1, nic58_db_counts
                assert nic58_db_counts["subjects"] == 1, nic58_db_counts
                assert nic58_db_counts["topics"] == 1, nic58_db_counts
                assert nic58_db_counts["exam_topic_links"] == 1, nic58_db_counts

                # Rotas inexistentes T-34 e T-35
                page.goto(f"{base_url}/edital/materia/inexistente", wait_until="networkidle")
                page.get_by_role("heading", name="Matéria não encontrada").wait_for()
                assert_no_forbidden_copy(page, forbidden_patterns, "t34_not_found")
                page.goto(f"{base_url}/edital/topico/inexistente", wait_until="networkidle")
                page.get_by_role("heading", name="Tópico não encontrado").wait_for()
                assert_no_forbidden_copy(page, forbidden_patterns, "t35_not_found")

                results["scenarios"]["nic58_error_matrix"] = {
                    "status": "PASS",
                    "examErrors": exam_errors,
                    "subjectErrors": subject_errors,
                    "topicErrors": topic_errors,
                    "dbCounts": nic58_db_counts,
                    "notFoundRoutes": {"t34": "PASS", "t35": "PASS"},
                }
                ctx_nic58_err.close()

                # 14. NIC-75 (Mundo: T-41, T-43, T-45) fluxo feliz, estado vazio, contraste Ocre-Cerrado, overflow e AC-88
                strict_world_forbidden = re.compile(
                    r"\b(Onda(\s+[123])?|protótipo|placeholder|mock|demonstração|amostra|REQ-|AC-|NIC-|BYOK|sandbox)\b",
                    re.IGNORECASE,
                )

                def assert_strict_world_copy(target_page: Page, label: str) -> None:
                    assert_no_forbidden_copy(target_page, forbidden_patterns, label)
                    body_text = target_page.inner_text("body")
                    match = strict_world_forbidden.search(body_text)
                    if match:
                        raise AssertionError(
                            f"[{label}] Termo proibido estrito visivel em Mundo: {match.group(0)!r}"
                        )

                def check_world_overflow(target_page: Page, label: str) -> dict[str, int]:
                    ov_map: dict[str, int] = {}
                    for width in (1280, 360, 320):
                        target_page.set_viewport_size({"width": width, "height": 800})
                        target_page.wait_for_timeout(80)
                        ov = max(
                            0,
                            target_page.evaluate(
                                "document.documentElement.scrollWidth - window.innerWidth"
                            ),
                        )
                        ov_map[str(width)] = ov
                        assert ov == 0, f"Overflow {ov}px em {label} ({width}px)"
                    target_page.set_viewport_size({"width": 1280, "height": 800})
                    return ov_map

                ctx_nic75 = browser.new_context(viewport={"width": 1280, "height": 800})
                page = ctx_nic75.new_page()
                attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                enter_local_mode(page, base_url)

                # T-41 Radar de Concursos
                page.goto(f"{base_url}/mundo", wait_until="networkidle")
                page.get_by_role("heading", name="Mundo", exact=True).wait_for()
                assert page.get_by_role("tablist", name="Áreas de Mundo").is_visible()
                assert (
                    page.get_by_role("tab", name="Radar de Concursos").get_attribute(
                        "aria-selected"
                    )
                    == "true"
                )
                radar_alt = page.locator("main").get_by_role("img").get_attribute("alt") or ""
                assert 0 < len(radar_alt) <= 125, radar_alt
                assert_strict_world_copy(page, "t41_radar")
                t41_ov = check_world_overflow(page, "t41_radar")

                # Navegacao por teclado nas abas
                page.get_by_role("tab", name="Radar de Concursos").focus()
                page.keyboard.press("ArrowRight")
                assert page.evaluate("document.activeElement?.textContent?.trim()") == "Atualidades"
                page.keyboard.press("End")
                assert page.evaluate("document.activeElement?.textContent?.trim()") == "Minhas Provas"
                page.keyboard.press("Home")
                assert (
                    page.evaluate("document.activeElement?.textContent?.trim()")
                    == "Radar de Concursos"
                )

                # T-43 Atualidades
                page.get_by_role("tab", name="Atualidades").click()
                page.wait_for_url("**/mundo/atualidades")
                page.get_by_role("heading", name="Atualidades", exact=True).wait_for()
                assert (
                    page.get_by_role("tab", name="Atualidades").get_attribute("aria-selected")
                    == "true"
                )
                news_alt = page.locator("main").get_by_role("img").get_attribute("alt") or ""
                assert 0 < len(news_alt) <= 125, news_alt
                assert_strict_world_copy(page, "t43_atualidades")
                t43_ov = check_world_overflow(page, "t43_atualidades")

                # T-45 Minhas Provas (estado vazio)
                page.get_by_role("link", name="Ir para Minhas Provas").click()
                page.wait_for_url("**/mundo/minhas-provas")
                page.get_by_role("heading", name="Nenhuma prova cadastrada").wait_for()
                assert (
                    page.get_by_role("tab", name="Minhas Provas").get_attribute("aria-selected")
                    == "true"
                )
                empty_alt = page.locator("main").get_by_role("img").get_attribute("alt") or ""
                assert 0 < len(empty_alt) <= 125, empty_alt
                assert (
                    page.get_by_role("link", name="Cadastrar minha prova").get_attribute("href")
                    == "/config/concursos"
                )
                assert_strict_world_copy(page, "t45_empty")
                t45_empty_ov = check_world_overflow(page, "t45_empty")

                # Semeia provas com datas relativas ao dia UTC atual para determinismo
                page.evaluate(
                    """() => new Promise((resolve, reject) => {
                      function addDays(offset) {
                        const now = new Date();
                        const base = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + offset);
                        return new Date(base).toISOString().slice(0, 10);
                      }
                      const nowIso = new Date().toISOString();
                      const req = indexedDB.open('guara_local_db');
                      req.onerror = () => reject(req.error);
                      req.onsuccess = () => {
                        const db = req.result;
                        const tx = db.transaction('exam_profiles', 'readwrite');
                        const store = tx.objectStore('exam_profiles');
                        const rows = [
                          { id: 'exam-archived', name: 'BB Arquivado', board: 'Cesgranrio', examDate: addDays(10), status: 'archived' },
                          { id: 'exam-past', name: 'PF Anterior', board: 'Cebraspe', examDate: addDays(-3), status: 'active' },
                          { id: 'exam-upcoming', name: 'TSE Unificado', board: 'Cebraspe', examDate: addDays(42), status: 'active' },
                          { id: 'exam-today', name: 'TRT Hoje', board: 'FCC', examDate: addDays(0), status: 'active' },
                          { id: 'exam-sprint', name: 'TRF 1ª Região', board: 'FGV', examDate: addDays(5), status: 'active' },
                        ];
                        for (const item of rows) {
                          store.put({
                            id: item.id,
                            accountId: 'local',
                            createdAt: nowIso,
                            updatedAt: nowIso,
                            deletedAt: null,
                            revision: 1,
                            name: item.name,
                            category: 'Tribunais',
                            questionFormat: 'auto',
                            targetExam: item.name,
                            level: 'superior',
                            aiGuidelines: '',
                            radarArea: 'Tribunais',
                            radarKeywords: [],
                            board: item.board,
                            examDate: item.examDate,
                            status: item.status,
                          });
                        }
                        tx.oncomplete = () => { db.close(); resolve(true); };
                        tx.onerror = () => { db.close(); reject(tx.error); };
                      };
                    })"""
                )

                page.reload(wait_until="networkidle")
                page.get_by_test_id("my-exam-row-exam-sprint").wait_for()

                ordered_ids = page.evaluate(
                    """() => Array.from(document.querySelectorAll('[data-testid^="my-exam-row-"]'))
                      .map(el => el.getAttribute('data-testid'))"""
                )
                assert ordered_ids == [
                    "my-exam-row-exam-sprint",
                    "my-exam-row-exam-upcoming",
                    "my-exam-row-exam-today",
                    "my-exam-row-exam-past",
                ], ordered_ids

                sprint_countdown_meta = page.evaluate(
                    """() => {
                      const el = document.querySelector('[data-testid="exam-countdown-exam-sprint"]');
                      const cs = el ? getComputedStyle(el) : null;
                      return {
                        text: el ? el.textContent.trim() : '',
                        fontVariantNumeric: cs ? cs.fontVariantNumeric : '',
                        nestedBoxes: document.querySelectorAll('li article, li [data-slot="card"]').length,
                      };
                    }"""
                )
                assert sprint_countdown_meta["text"] == "5 dias", sprint_countdown_meta
                assert "tabular-nums" in sprint_countdown_meta["fontVariantNumeric"], sprint_countdown_meta
                assert sprint_countdown_meta["nestedBoxes"] == 0, sprint_countdown_meta

                assert "Reta final" in page.get_by_test_id("my-exam-row-exam-sprint").inner_text()
                assert page.get_by_test_id("exam-countdown-exam-upcoming").inner_text().strip() == "42 dias"
                assert page.get_by_test_id("exam-countdown-exam-today").inner_text().strip() == "Hoje"
                assert page.get_by_test_id("exam-countdown-exam-past").inner_text().strip() == "Encerrada"

                # Contraste Ocre-Cerrado WCAG 2.2 AA em claro e escuro
                ochre_light = measure_contrast(page, '[data-testid="exam-countdown-exam-sprint"]')
                assert (ochre_light["ratio"] or 0) >= 4.5, ochre_light
                page.get_by_role("button", name="Ativar tema escuro").click()
                page.wait_for_timeout(80)
                ochre_dark = measure_contrast(page, '[data-testid="exam-countdown-exam-sprint"]')
                assert (ochre_dark["ratio"] or 0) >= 4.5, ochre_dark
                page.get_by_role("button", name="Ativar tema claro").click()
                page.wait_for_timeout(80)

                # Secao arquivada recolhivel
                toggle_archived = page.get_by_role("button", name="Provas arquivadas (1)")
                assert toggle_archived.get_attribute("aria-expanded") == "false"
                assert page.get_by_text("BB Arquivado").count() == 0
                toggle_archived.click()
                assert toggle_archived.get_attribute("aria-expanded") == "true"
                page.get_by_text("BB Arquivado").wait_for()
                assert page.get_by_test_id("exam-countdown-exam-archived").inner_text().strip() == "Arquivada"

                assert_strict_world_copy(page, "t45_populated")
                t45_populated_ov = check_world_overflow(page, "t45_populated")

                # Link Editar em Concursos + Abrir no Edital ativa o concurso selecionado
                assert (
                    page.get_by_role("link", name="Editar em Concursos").first.get_attribute("href")
                    == "/config/concursos"
                )
                page.get_by_test_id("my-exam-row-exam-upcoming").get_by_role(
                    "button", name="Abrir no Edital"
                ).click()
                page.wait_for_url("**/edital")
                page.wait_for_function(
                    "() => document.querySelector('#guara-exam-selector')?.value === 'exam-upcoming'"
                )

                results["scenarios"]["nic75_world_happy_and_empty"] = {
                    "status": "PASS",
                    "orderedRows": ordered_ids,
                    "sprintCountdownMeta": sprint_countdown_meta,
                    "ochreContrastLight": ochre_light["ratio"],
                    "ochreContrastDark": ochre_dark["ratio"],
                    "overflowPx": {
                        "t41": t41_ov,
                        "t43": t43_ov,
                        "t45Empty": t45_empty_ov,
                        "t45Populated": t45_populated_ov,
                    },
                    "openInSyllabusActivatedExam": "exam-upcoming",
                }
                ctx_nic75.close()

                # 15. NIC-75 matriz de erros e resiliencia (/mundo/inexistente, datas invalidas/ausentes, nome longo em 320px)
                ctx_nic75_err = browser.new_context(viewport={"width": 1280, "height": 800})
                page = ctx_nic75_err.new_page()
                attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                enter_local_mode(page, base_url)

                # Rota desconhecida dentro de /mundo/*
                page.goto(f"{base_url}/mundo/inexistente", wait_until="networkidle")
                page.get_by_role("heading", name="Página não encontrada").wait_for()
                assert_strict_world_copy(page, "mundo_not_found")
                page.get_by_role("link", name="Ir para Hoje").first.click()
                page.wait_for_url("**/hoje")

                # Provas com datas malformadas/ausentes e nome muito longo
                long_name = "Concurso Público Unificado de Especialistas em Políticas Públicas e Gestão Governamental Federal"
                page.evaluate(
                    """(longName) => new Promise((resolve, reject) => {
                      const nowIso = new Date().toISOString();
                      const req = indexedDB.open('guara_local_db');
                      req.onerror = () => reject(req.error);
                      req.onsuccess = () => {
                        const db = req.result;
                        const tx = db.transaction('exam_profiles', 'readwrite');
                        const store = tx.objectStore('exam_profiles');
                        const rows = [
                          { id: 'bad-calendar', name: 'BACEN Inválido', examDate: '2027-02-31' },
                          { id: 'bad-text', name: 'IBGE Corrompido', examDate: 'data-invalida' },
                          { id: 'no-date', name: longName, examDate: null },
                        ];
                        for (const item of rows) {
                          store.put({
                            id: item.id,
                            accountId: 'local',
                            createdAt: nowIso,
                            updatedAt: nowIso,
                            deletedAt: null,
                            revision: 1,
                            name: item.name,
                            category: 'Geral',
                            questionFormat: 'auto',
                            targetExam: item.name,
                            level: 'superior',
                            aiGuidelines: '',
                            radarArea: 'Geral',
                            radarKeywords: [],
                            examDate: item.examDate,
                            status: 'active',
                          });
                        }
                        tx.oncomplete = () => { db.close(); resolve(true); };
                        tx.onerror = () => { db.close(); reject(tx.error); };
                      };
                    })""",
                    long_name,
                )

                page.goto(f"{base_url}/mundo/minhas-provas", wait_until="networkidle")
                page.get_by_test_id("my-exam-row-bad-calendar").wait_for()
                for row_id in ("bad-calendar", "bad-text", "no-date"):
                    row_text = page.get_by_test_id(f"my-exam-row-{row_id}").inner_text()
                    assert "Data a definir" in row_text, (row_id, row_text)
                    assert "Sem data" in row_text, (row_id, row_text)
                    assert "NaN" not in row_text, (row_id, row_text)
                assert_strict_world_copy(page, "t45_invalid_dates")
                err_ov = check_world_overflow(page, "t45_invalid_dates")

                results["scenarios"]["nic75_error_matrix"] = {
                    "status": "PASS",
                    "notFoundRoute": "/mundo/inexistente",
                    "invalidDatesHandled": ["bad-calendar", "bad-text", "no-date"],
                    "overflowPx": err_ov,
                }
                ctx_nic75_err.close()

                # Helper local clean-room para gerar PDF 1.4 sintético real (zero dependências externas)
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
                            escaped = text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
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

                def seed_single_exam(target_page: Page, exam_id: str, exam_name: str) -> None:
                    target_page.evaluate(
                        """({ id, name }) => new Promise((resolve, reject) => {
                          const nowIso = new Date().toISOString();
                          const req = indexedDB.open('guara_local_db');
                          req.onerror = () => reject(req.error);
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction(['exam_profiles', 'app_settings'], 'readwrite');
                            tx.objectStore('exam_profiles').put({
                              id,
                              accountId: 'local',
                              createdAt: nowIso,
                              updatedAt: nowIso,
                              deletedAt: null,
                              revision: 1,
                              name,
                              category: 'Tribunais',
                              questionFormat: 'auto',
                              scoringMode: 'standard',
                              targetExam: name,
                              level: 'superior',
                              aiGuidelines: '',
                              radarArea: 'Tribunais',
                              radarKeywords: [],
                              board: 'FCC',
                              examDate: null,
                              status: 'active',
                            });
                            tx.objectStore('app_settings').put({
                              id: 'setting-active-exam-' + id,
                              accountId: 'local',
                              createdAt: nowIso,
                              updatedAt: nowIso,
                              deletedAt: null,
                              revision: 1,
                              key: 'active_exam_profile',
                              value: id,
                            });
                            tx.oncomplete = () => { db.close(); resolve(true); };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                        })""",
                        {"id": exam_id, "name": exam_name},
                    )

                with tempfile.TemporaryDirectory() as pdf_tmp:
                    valid_pdf_path = Path(pdf_tmp) / "edital-trf.pdf"
                    valid_pdf_path.write_bytes(
                        build_synthetic_pdf_bytes(
                            [
                                [
                                    ("DIREITO ADMINISTRATIVO", 40, 740),
                                    ("1. Atos administrativos", 40, 710),
                                    ("2. Poderes administrativos", 40, 690),
                                ],
                                [
                                    ("LINGUA PORTUGUESA", 40, 740),
                                    ("1. Interpretacao de textos", 40, 710),
                                    ("2. Concordancia verbal", 40, 690),
                                ],
                            ]
                        )
                    )
                    fake_txt_pdf_path = Path(pdf_tmp) / "falso.pdf"
                    fake_txt_pdf_path.write_text("Este arquivo e texto puro.", encoding="utf-8")
                    empty_pdf_path = Path(pdf_tmp) / "vazio.pdf"
                    empty_pdf_path.write_bytes(b"")
                    corrupted_pdf_path = Path(pdf_tmp) / "corrompido.pdf"
                    corrupted_pdf_path.write_bytes(b"%PDF-1.4\n%%CORRUPTED-DATA-INVALID%%")

                    # 16. NIC-59 (T-36 /edital/importar) fluxo feliz com PDF real em Web Worker, G-03, edicao, reenvio duplicado e busca por cargo sem IA
                    ctx_nic59 = browser.new_context(viewport={"width": 1280, "height": 800})
                    page = ctx_nic59.new_page()
                    attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                    enter_local_mode(page, base_url)
                    seed_single_exam(page, "exam-nic59", "TRF 4ª Região")

                    page.goto(f"{base_url}/edital", wait_until="networkidle")
                    page.get_by_role("link", name="Importar edital").click()
                    page.wait_for_url("**/edital/importar")
                    page.get_by_role("heading", name="Importar edital").wait_for()
                    assert_strict_world_copy(page, "t36_initial")
                    t36_initial_ov = check_world_overflow(page, "t36_initial")
                    t36_light_h1 = measure_contrast(page, "h1")
                    assert (t36_light_h1["ratio"] or 0) >= 4.5, t36_light_h1

                    page.locator("#pdf-upload-input").set_input_files(str(valid_pdf_path))
                    page.get_by_test_id("syllabus-review-summary").wait_for(timeout=15000)
                    summary_text = page.get_by_test_id("syllabus-review-summary").inner_text()
                    assert "4 novos · 0 vinculados · 0 ignorados" in summary_text, summary_text

                    # Zero caixas aninhadas na tabela de revisão
                    review_nested = page.evaluate(
                        "document.querySelectorAll('li article, li [data-slot=\"card\"]').length"
                    )
                    assert review_nested == 0, review_nested

                    # Verifica registro concluído em G-03 (Atividades)
                    page.get_by_role("button", name="Atividades").click()
                    page.get_by_role("dialog", name="Atividades recentes").wait_for()
                    activities_text = page.get_by_role("dialog", name="Atividades recentes").inner_text()
                    assert "Lendo edital em PDF" in activities_text, activities_text
                    assert "100%" in activities_text, activities_text
                    page.get_by_role("button", name="Fechar atividades").click()

                    # Edita primeiro tópico na revisão antes de gravar
                    first_topic_input = page.locator('input[id^="review-top-"]').first
                    first_topic_input.fill("Atos Administrativos e Espécies")
                    t36_review_ov = check_world_overflow(page, "t36_review")
                    assert_strict_world_copy(page, "t36_review")

                    # Contraste modo escuro na revisão
                    page.get_by_role("button", name="Ativar tema escuro").click()
                    page.wait_for_timeout(80)
                    t36_dark_h1 = measure_contrast(page, "h1")
                    assert (t36_dark_h1["ratio"] or 0) >= 4.5, t36_dark_h1
                    page.get_by_role("button", name="Ativar tema claro").click()
                    page.wait_for_timeout(80)

                    page.get_by_role("button", name="Confirmar importação").click()
                    page.get_by_role("heading", name="Edital importado").wait_for()
                    page.get_by_role("link", name="Abrir no Edital").click()
                    page.wait_for_url("**/edital")
                    page.get_by_text("Direito Administrativo").first.wait_for()
                    page.get_by_text("Atos Administrativos e Espécies").first.wait_for()

                    # Reenvia o mesmo PDF e confirma detecção de duplicados
                    page.goto(f"{base_url}/edital/importar", wait_until="networkidle")
                    page.locator("#pdf-upload-input").set_input_files(str(valid_pdf_path))
                    page.get_by_test_id("syllabus-review-summary").wait_for(timeout=15000)
                    dup_count = page.get_by_text("Duplicado", exact=True).count()
                    assert dup_count == 3, f"Esperava 3 duplicados no reenvio, obtive {dup_count}"
                    reupload_summary = page.get_by_test_id("syllabus-review-summary").inner_text()
                    assert "1 novos · 0 vinculados · 3 ignorados" in reupload_summary, reupload_summary

                    # Cancela revisão sem gravar e testa Busca por cargo offline (link para /config/ia)
                    page.get_by_role("button", name="Cancelar").click()
                    page.get_by_role("tab", name="Busca por cargo").click()
                    assert_strict_world_copy(page, "t36_role_search")
                    t36_role_ov = check_world_overflow(page, "t36_role_search")
                    page.get_by_label("Cargo desejado").fill("Analista Judiciário")
                    page.get_by_role("button", name="Gerar sugestão de edital").click()
                    config_ai_link = page.get_by_role("link", name="Configurar IA")
                    config_ai_link.wait_for()
                    assert config_ai_link.get_attribute("href") == "/config/ia"

                    results["scenarios"]["nic59_syllabus_import_happy"] = {
                        "status": "PASS",
                        "initialSummary": summary_text,
                        "reuploadSummary": reupload_summary,
                        "reuploadDuplicates": dup_count,
                        "activityCenterRecorded": True,
                        "contrastLightH1": t36_light_h1["ratio"],
                        "contrastDarkH1": t36_dark_h1["ratio"],
                        "overflowPx": {
                            "initial": t36_initial_ov,
                            "review": t36_review_ov,
                            "roleSearch": t36_role_ov,
                        },
                    }
                    ctx_nic59.close()

                    # 17. NIC-59 matriz de erros (arquivo .txt/.pdf vazio/PDF corrompido/busca por cargo inválida)
                    ctx_nic59_err = browser.new_context(viewport={"width": 1280, "height": 800})
                    page = ctx_nic59_err.new_page()
                    attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                    enter_local_mode(page, base_url)
                    seed_single_exam(page, "exam-nic59-err", "TSE Unificado")

                    page.goto(f"{base_url}/edital/importar", wait_until="networkidle")
                    page.get_by_role("heading", name="Importar edital").wait_for()

                    pdf_error_cases: dict[str, str] = {}
                    for case_name, bad_path in (
                        ("txt_renamed_pdf", fake_txt_pdf_path),
                        ("empty_pdf", empty_pdf_path),
                        ("corrupted_pdf", corrupted_pdf_path),
                    ):
                        page.locator("#pdf-upload-input").set_input_files(str(bad_path))
                        page.locator('[role="alert"]').first.wait_for(timeout=15000)
                        assert page.locator('[role="alert"]').count() == 1, case_name
                        pdf_error_cases[case_name] = page.locator('[role="alert"]').first.inner_text()

                    page.get_by_role("tab", name="Busca por cargo").click()
                    page.get_by_role("button", name="Gerar sugestão de edital").click()
                    page.locator('[role="alert"]').first.wait_for()
                    assert page.locator('[role="alert"]').count() == 1, "invalid_role_search"
                    role_error_msg = page.locator('[role="alert"]').first.inner_text()

                    nic59_err_counts = page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const req = indexedDB.open('guara_local_db');
                          req.onerror = () => reject(req.error);
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction(['subjects', 'topics', 'exam_topic_links'], 'readonly');
                            const out = {};
                            let pending = 3;
                            for (const storeName of ['subjects', 'topics', 'exam_topic_links']) {
                              const all = tx.objectStore(storeName).getAll();
                              all.onsuccess = () => {
                                out[storeName] = all.result.length;
                                pending -= 1;
                                if (pending === 0) { db.close(); resolve(out); }
                              };
                            }
                          };
                        })"""
                    )
                    assert nic59_err_counts == {
                        "subjects": 0,
                        "topics": 0,
                        "exam_topic_links": 0,
                    }, nic59_err_counts
                    err_ov_nic59 = check_world_overflow(page, "t36_error_matrix")
                    assert_strict_world_copy(page, "t36_error_matrix")

                    results["scenarios"]["nic59_error_matrix"] = {
                        "status": "PASS",
                        "pdfErrors": pdf_error_cases,
                        "roleSearchError": role_error_msg,
                        "dbCounts": nic59_err_counts,
                        "overflowPx": err_ov_nic59,
                    }
                    ctx_nic59_err.close()

                    # Helper local clean-room para gerar PNG RGBA mínimo (4x4) sem dependências externas
                    def build_tiny_png_bytes() -> bytes:
                        import struct
                        import zlib

                        width, height = 4, 4
                        raw_rows = b"".join(
                            b"\x00" + (b"\xb8\x44\x18\xff" * width) for _ in range(height)
                        )

                        def png_chunk(chunk_type: bytes, data: bytes) -> bytes:
                            crc = zlib.crc32(chunk_type + data) & 0xFFFFFFFF
                            return struct.pack(">I", len(data)) + chunk_type + data + struct.pack(">I", crc)

                        ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
                        return (
                            b"\x89PNG\r\n\x1a\n"
                            + png_chunk(b"IHDR", ihdr)
                            + png_chunk(b"IDAT", zlib.compress(raw_rows))
                            + png_chunk(b"IEND", b"")
                        )

                    exam_2col_pdf_path = Path(pdf_tmp) / "prova-2col.pdf"
                    exam_2col_pdf_path.write_bytes(
                        build_synthetic_pdf_bytes(
                            [
                                [
                                    ("Texto para as questoes 1 a 2", 40, 770),
                                    ("A administracao publica observa principios expressos.", 40, 750),
                                    ("1. Segundo o texto, e principio expresso:", 40, 710),
                                    ("A) Legalidade", 40, 690),
                                    ("B) Pessoalidade", 40, 670),
                                    ("C) Sigilo absoluto", 40, 650),
                                    ("D) Informalidade", 40, 630),
                                    ("2. O texto acima refere-se a:", 40, 590),
                                    ("A) Direito penal", 40, 570),
                                    ("B) Administracao publica", 40, 550),
                                    ("C) Processo civil", 40, 530),
                                    ("D) Contabilidade", 40, 510),
                                    ("3. Na coluna direita, assinale a opcao correta:", 310, 750),
                                    ("A) Opcao alfa", 310, 730),
                                    ("B) Opcao beta", 310, 710),
                                    ("C) Opcao gama", 310, 690),
                                    ("D) Opcao delta", 310, 670),
                                ]
                            ]
                        )
                    )
                    answer_key_pdf_path = Path(pdf_tmp) / "gabarito-oficial.pdf"
                    answer_key_pdf_path.write_bytes(
                        build_synthetic_pdf_bytes(
                            [
                                [
                                    ("GABARITO OFICIAL DEFINITIVO", 40, 760),
                                    ("1 - A", 40, 730),
                                    ("2 - ANULADA", 40, 710),
                                    ("3 - C (ALTERADA)", 40, 690),
                                ]
                            ]
                        )
                    )
                    exam_reimport_pdf_path = Path(pdf_tmp) / "prova-reimportacao.pdf"
                    exam_reimport_pdf_path.write_bytes(
                        build_synthetic_pdf_bytes(
                            [
                                [
                                    ("1. Assinale o principio da eficiencia na CF:", 40, 740),
                                    ("A) Eficiencia", 40, 720),
                                    ("B) Omissao", 40, 700),
                                    ("C) Nepotismo", 40, 680),
                                    ("D) Arbitrio", 40, 660),
                                    ("2. Qual ente integra a administracao direta?", 40, 620),
                                    ("A) Autarquia", 40, 600),
                                    ("B) Uniao", 40, 580),
                                    ("C) Fundacao", 40, 560),
                                    ("D) Empresa publica", 40, 540),
                                ]
                            ]
                        )
                    )
                    valid_png_path = Path(pdf_tmp) / "figura-q1.png"
                    valid_png_path.write_bytes(build_tiny_png_bytes())
                    fake_png_path = Path(pdf_tmp) / "falsa-imagem.png"
                    fake_png_path.write_text("<script>alert(1)</script>", encoding="utf-8")

                    # 18. NIC-73 (T-39 / T-40) fluxo feliz: prova 2 colunas + gabarito separado (anulada/alterada) + texto-base + WebP em ObjectStoragePort + dedup + manual + remover pacote inicial
                    ctx_nic73 = browser.new_context(viewport={"width": 1280, "height": 800})
                    page = ctx_nic73.new_page()
                    attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                    enter_local_mode(page, base_url)
                    seed_single_exam(page, "exam-nic73", "TRF-3 Analista")

                    page.goto(f"{base_url}/edital", wait_until="networkidle")
                    page.get_by_role("link", name="Banco de provas").click()
                    page.wait_for_url("**/edital/provas")
                    page.get_by_role("heading", name="Banco de provas").wait_for()
                    assert_strict_world_copy(page, "t39_empty")
                    t39_empty_ov = check_world_overflow(page, "t39_empty")

                    page.get_by_role("link", name="Importar prova (PDF)").click()
                    page.wait_for_url("**/edital/provas/importar-pdf")
                    page.get_by_role("heading", name="Importar PDF de prova real").wait_for()
                    assert_strict_world_copy(page, "t40_initial")
                    t40_initial_ov = check_world_overflow(page, "t40_initial")
                    t40_light_h1 = measure_contrast(page, "h1")
                    assert (t40_light_h1["ratio"] or 0) >= 4.5, t40_light_h1

                    page.get_by_label("Título do pacote").fill("TRF-3 Analista 2025")
                    page.get_by_label("Banca").fill("FGV")
                    page.get_by_label("Ano").fill("2025")
                    page.get_by_label("Órgão").fill("TRF-3")
                    page.get_by_label("Cargo").fill("Analista Judiciário")
                    page.locator("#exam-pdf-input").set_input_files(str(exam_2col_pdf_path))
                    page.locator("#answer-key-pdf-input").set_input_files(str(answer_key_pdf_path))
                    page.get_by_role("button", name="Extrair questões").click()

                    page.get_by_test_id("exam-import-summary").wait_for(timeout=20000)
                    t40_summary = page.get_by_test_id("exam-import-summary").inner_text()
                    assert "3 novas · 0 duplicadas ignoradas" in t40_summary, t40_summary

                    # Zero caixas aninhadas na revisão
                    t40_nested = page.evaluate(
                        "document.querySelectorAll('li article, li [data-slot=\"card\"]').length"
                    )
                    assert t40_nested == 0, t40_nested

                    # Confirma G-03 (Atividades) registrando leitura da prova
                    page.get_by_role("button", name="Atividades").click()
                    page.get_by_role("dialog", name="Atividades recentes").wait_for()
                    t40_act_text = page.get_by_role("dialog", name="Atividades recentes").inner_text()
                    assert "Lendo prova em PDF" in t40_act_text, t40_act_text
                    assert "100%" in t40_act_text, t40_act_text
                    page.get_by_role("button", name="Fechar atividades").click()

                    # Confirma badges Anulada e Alterada + texto-base agrupado
                    review_body = page.inner_text("main")
                    assert "Anulada" in review_body, review_body
                    assert "Alterada" in review_body, review_body
                    assert "Texto para as questoes 1 a 2" in review_body, review_body

                    # Anexa imagem PNG válida na Q1 -> reencode WebP no IndexedDbBlobAdapter
                    first_q_row = page.get_by_test_id("review-question-row-1")
                    first_q_row.get_by_role("button", name="Anexar ou recortar imagem").click()
                    page.get_by_role("dialog", name="Anexar ou recortar imagem").wait_for()
                    page.get_by_role("button", name="Enviar imagem").click()
                    page.locator("#question-image-upload").set_input_files(str(valid_png_path))
                    page.get_by_label("Texto alternativo (obrigatório)").fill("Figura da questão 1")
                    page.get_by_role("button", name="Anexar imagem").click()
                    page.get_by_alt_text("Figura da questão 1").wait_for(timeout=10000)

                    # Edita enunciado da Q1 antes de confirmar
                    first_stmt = first_q_row.get_by_label("Enunciado")
                    first_stmt.fill("Segundo o texto revisado, é princípio expresso na Constituição:")

                    assert_strict_world_copy(page, "t40_review")
                    t40_review_ov = check_world_overflow(page, "t40_review")
                    page.get_by_role("button", name="Ativar tema escuro").click()
                    page.wait_for_timeout(80)
                    t40_dark_h1 = measure_contrast(page, "h1")
                    assert (t40_dark_h1["ratio"] or 0) >= 4.5, t40_dark_h1
                    page.get_by_role("button", name="Ativar tema claro").click()
                    page.wait_for_timeout(80)

                    page.get_by_role("button", name="Confirmar importação").click()
                    page.get_by_test_id("exam-import-result").wait_for(timeout=15000)
                    t40_result = page.get_by_test_id("exam-import-result").inner_text()
                    assert "3 adicionadas · 0 duplicadas ignoradas" in t40_result, t40_result

                    # Reimportação exata do mesmo PDF (sem edição) confirmando 0 adicionadas · 2 duplicadas ignoradas
                    page.get_by_role("button", name="Importar outra prova").click()
                    page.get_by_label("Título do pacote").fill("TCE-SP 2025")
                    page.get_by_label("Banca").fill("VUNESP")
                    page.get_by_label("Ano").fill("2025")
                    page.get_by_label("Órgão").fill("TCE-SP")
                    page.get_by_label("Cargo").fill("Auditor")
                    page.locator("#exam-pdf-input").set_input_files(str(exam_reimport_pdf_path))
                    page.get_by_role("button", name="Extrair questões").click()
                    page.get_by_test_id("exam-import-summary").wait_for(timeout=15000)
                    page.get_by_role("button", name="Confirmar importação").click()
                    page.get_by_test_id("exam-import-result").wait_for(timeout=15000)
                    assert "2 adicionadas · 0 duplicadas ignoradas" in page.get_by_test_id("exam-import-result").inner_text()

                    page.get_by_role("button", name="Importar outra prova").click()
                    page.get_by_label("Título do pacote").fill("TCE-SP 2025 Reenvio")
                    page.get_by_label("Banca").fill("VUNESP")
                    page.get_by_label("Ano").fill("2025")
                    page.get_by_label("Órgão").fill("TCE-SP")
                    page.get_by_label("Cargo").fill("Auditor")
                    page.locator("#exam-pdf-input").set_input_files(str(exam_reimport_pdf_path))
                    page.get_by_role("button", name="Extrair questões").click()
                    page.get_by_test_id("exam-import-summary").wait_for(timeout=15000)
                    assert "0 novas · 2 duplicadas ignoradas" in page.get_by_test_id("exam-import-summary").inner_text()
                    page.get_by_role("button", name="Confirmar importação").click()
                    page.get_by_test_id("exam-import-result").wait_for(timeout=15000)
                    reimport_result_text = page.get_by_test_id("exam-import-result").inner_text()
                    assert "0 adicionadas · 2 duplicadas ignoradas" in reimport_result_text, reimport_result_text

                    # Verifica blob WebP gravado exclusivamente em ObjectStoragePort e zero em localStorage
                    blob_check = page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const lsKeys = Object.keys(localStorage).map(k => ({ k, v: localStorage.getItem(k) || '' }));
                          const leakedToLs = lsKeys.some(entry => entry.v.includes('image/webp') || entry.v.includes('blob_objects'));
                          const req = indexedDB.open('guara_blob_objects_db');
                          req.onerror = () => reject(req.error);
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction('blob_objects', 'readonly');
                            const all = tx.objectStore('blob_objects').getAll();
                            all.onsuccess = () => {
                              db.close();
                              resolve({
                                leakedToLs,
                                count: all.result.length,
                                mimeTypes: all.result.map(r => r.mimeType),
                                keys: all.result.map(r => r.objectKey),
                              });
                            };
                          };
                        })"""
                    )
                    assert blob_check["leakedToLs"] is False, blob_check
                    assert blob_check["count"] >= 1, blob_check
                    assert all(m == "image/webp" for m in blob_check["mimeTypes"]), blob_check
                    assert all(re.fullmatch(r"[a-f0-9]{64}\.webp", k) for k in blob_check["keys"]), blob_check

                    # Volta para T-39 (/edital/provas), verifica metadados, imagem, toggle ativo/inativo, questão manual e remoção de pacote inicial
                    page.get_by_role("link", name="Abrir Banco de provas").click()
                    page.wait_for_url("**/edital/provas")
                    page.get_by_text("TRF-3 Analista 2025").wait_for()
                    assert "FGV" in page.inner_text("main")
                    assert "2025" in page.inner_text("main")
                    assert "TRF-3" in page.inner_text("main")
                    assert "Analista Judiciário" in page.inner_text("main")
                    page.get_by_role("button", name="TRF-3 Analista 2025", exact=True).click()
                    page.get_by_alt_text("Figura da questão 1").wait_for(timeout=10000)

                    # Toggle ativo/inativo
                    pkg_switch = page.get_by_role("switch", name="Ativar ou desativar TRF-3 Analista 2025")
                    assert pkg_switch.get_attribute("aria-checked") == "true"
                    pkg_switch.click()
                    page.wait_for_timeout(120)
                    assert pkg_switch.get_attribute("aria-checked") == "false"

                    # Cadastrar questão manual
                    page.get_by_role("button", name="Adicionar questão manual").click()
                    manual_dialog = page.get_by_role("dialog", name="Adicionar questão manual")
                    manual_dialog.wait_for()
                    manual_dialog.get_by_label("Banca").fill("CEBRASPE")
                    manual_dialog.get_by_label("Ano").fill("2024")
                    manual_dialog.get_by_label("Órgão").fill("PF")
                    manual_dialog.get_by_label("Cargo").fill("Agente")
                    manual_dialog.get_by_label("Formato").select_option("cebraspe_tf")
                    manual_dialog.get_by_label("Enunciado").fill("A competência administrativa é irrenunciável nos termos da lei.")
                    manual_dialog.get_by_label("Gabarito oficial").select_option("C_TF")
                    manual_dialog.get_by_role("button", name="Salvar questão").click()
                    page.get_by_text("PF — Agente (2024)").wait_for()

                    # Semear pacote starter_public e confirmar remoção acessível
                    page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const nowIso = new Date().toISOString();
                          const req = indexedDB.open('guara_local_db');
                          req.onerror = () => reject(req.error);
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction(['exam_packages', 'questions'], 'readwrite');
                            tx.objectStore('exam_packages').put({
                              id: 'starter-pkg-e2e',
                              accountId: 'local',
                              createdAt: nowIso,
                              updatedAt: nowIso,
                              deletedAt: null,
                              revision: 1,
                              title: 'Coleção inicial pública',
                              board: 'FCC',
                              year: 2024,
                              agency: 'TRT-2',
                              role: 'Técnico',
                              level: 'medio',
                              format: 'multiple_choice_4',
                              source: 'starter_public',
                              enabled: true,
                              isRemovable: true,
                              questionCount: 1,
                            });
                            tx.objectStore('questions').put({
                              id: 'starter-q-e2e',
                              accountId: 'local',
                              createdAt: nowIso,
                              updatedAt: nowIso,
                              deletedAt: null,
                              revision: 1,
                              examPackageId: 'starter-pkg-e2e',
                              questionNumber: 1,
                              statement: 'Questão pública inicial sobre atos.',
                              alternatives: [],
                              officialAnswer: 'A',
                              answerStatus: 'valid',
                              board: 'FCC',
                              year: 2024,
                              agency: 'TRT-2',
                              role: 'Técnico',
                              assetIds: [],
                              contentHash: 'd'.repeat(64),
                              canonicalKey: 'exam:' + 'd'.repeat(64),
                              origin: 'real_exam',
                            });
                            tx.oncomplete = () => { db.close(); resolve(true); };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                        })"""
                    )
                    page.reload(wait_until="networkidle")
                    page.get_by_text("Coleção inicial pública").wait_for()
                    page.get_by_role("button", name="Remover Coleção inicial pública").click()
                    page.get_by_role("button", name="Confirmar remoção").click()
                    pkg_list = page.get_by_role("list", name="Pacotes de provas reais")
                    pkg_list.get_by_text("Coleção inicial pública").wait_for(state="detached", timeout=5000)
                    assert pkg_list.get_by_text("Coleção inicial pública").count() == 0

                    assert_strict_world_copy(page, "t39_populated")
                    t39_pop_ov = check_world_overflow(page, "t39_populated")

                    results["scenarios"]["nic73_question_bank_happy"] = {
                        "status": "PASS",
                        "t40Summary": t40_summary,
                        "t40Result": t40_result,
                        "reimportResult": reimport_result_text,
                        "blobCheck": blob_check,
                        "contrastLightH1": t40_light_h1["ratio"],
                        "contrastDarkH1": t40_dark_h1["ratio"],
                        "overflowPx": {
                            "t39Empty": t39_empty_ov,
                            "t39Populated": t39_pop_ov,
                            "t40Initial": t40_initial_ov,
                            "t40Review": t40_review_ov,
                        },
                    }
                    ctx_nic73.close()

                    # 19. NIC-73 matriz de erros (PDF inválido/vazio/corrompido, imagem inválida, formulário manual incompleto)
                    ctx_nic73_err = browser.new_context(viewport={"width": 1280, "height": 800})
                    page = ctx_nic73_err.new_page()
                    attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                    enter_local_mode(page, base_url)

                    # Manual incompleto em T-39
                    page.goto(f"{base_url}/edital/provas", wait_until="networkidle")
                    page.get_by_role("button", name="Adicionar questão manual").click()
                    manual_err_dlg = page.get_by_role("dialog", name="Adicionar questão manual")
                    manual_err_dlg.wait_for()
                    manual_err_dlg.get_by_role("button", name="Salvar questão").click()
                    manual_err_dlg.locator('[role="alert"]').first.wait_for()
                    assert manual_err_dlg.locator('[role="alert"]').count() == 1, "manual_incomplete"
                    manual_err_msg = manual_err_dlg.locator('[role="alert"]').first.inner_text()
                    manual_err_dlg.get_by_role("button", name="Cancelar").click()

                    # PDFs inválidos em T-40
                    page.goto(f"{base_url}/edital/provas/importar-pdf", wait_until="networkidle")
                    page.get_by_label("Título do pacote").fill("Prova Inválida")
                    page.get_by_label("Banca").fill("FGV")
                    page.get_by_label("Ano").fill("2025")
                    page.get_by_label("Órgão").fill("TRF")
                    page.get_by_label("Cargo").fill("Analista")

                    nic73_pdf_errors: dict[str, str] = {}
                    for case_name, bad_path in (
                        ("txt_renamed_pdf", fake_txt_pdf_path),
                        ("empty_pdf", empty_pdf_path),
                        ("corrupted_pdf", corrupted_pdf_path),
                    ):
                        page.locator("#exam-pdf-input").set_input_files(str(bad_path))
                        page.get_by_role("button", name="Extrair questões").click()
                        page.locator('[role="alert"]').first.wait_for(timeout=15000)
                        assert page.locator('[role="alert"]').count() == 1, case_name
                        nic73_pdf_errors[case_name] = page.locator('[role="alert"]').first.inner_text()

                    # Imagem inválida no CanvasCropDialog (usando PDF válido mínimo primeiro)
                    page.locator("#exam-pdf-input").set_input_files(str(exam_reimport_pdf_path))
                    page.get_by_role("button", name="Extrair questões").click()
                    page.get_by_test_id("exam-import-summary").wait_for(timeout=15000)
                    page.get_by_test_id("review-question-row-1").get_by_role(
                        "button", name="Anexar ou recortar imagem"
                    ).click()
                    page.get_by_role("dialog", name="Anexar ou recortar imagem").wait_for()
                    page.get_by_role("button", name="Enviar imagem").click()
                    page.locator("#question-image-upload").set_input_files(str(fake_png_path))
                    page.get_by_role("button", name="Anexar imagem").click()
                    dialog_alert = page.get_by_role("dialog", name="Anexar ou recortar imagem").locator('[role="alert"]')
                    dialog_alert.wait_for()
                    assert dialog_alert.count() == 1, "invalid_image_magic"
                    invalid_img_msg = dialog_alert.inner_text()
                    page.get_by_role("dialog", name="Anexar ou recortar imagem").get_by_role("button", name="Cancelar").click()

                    nic73_db_counts = page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const req = indexedDB.open('guara_local_db');
                          req.onerror = () => reject(req.error);
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction(['exam_packages', 'shared_passages', 'questions', 'question_assets'], 'readonly');
                            const out = {};
                            let pending = 4;
                            for (const storeName of ['exam_packages', 'shared_passages', 'questions', 'question_assets']) {
                              const all = tx.objectStore(storeName).getAll();
                              all.onsuccess = () => {
                                out[storeName] = all.result.length;
                                pending -= 1;
                                if (pending === 0) { db.close(); resolve(out); }
                              };
                            }
                          };
                        })"""
                    )
                    assert nic73_db_counts == {
                        "exam_packages": 0,
                        "shared_passages": 0,
                        "questions": 0,
                        "question_assets": 0,
                    }, nic73_db_counts
                    err_ov_nic73 = check_world_overflow(page, "t40_error_matrix")
                    assert_strict_world_copy(page, "t40_error_matrix")

                    results["scenarios"]["nic73_error_matrix"] = {
                        "status": "PASS",
                        "manualIncompleteError": manual_err_msg,
                        "pdfErrors": nic73_pdf_errors,
                        "invalidImageError": invalid_img_msg,
                        "dbCounts": nic73_db_counts,
                        "overflowPx": err_ov_nic73,
                    }
                    ctx_nic73_err.close()

                    # 20. NIC-60 fluxo feliz (T-37 /edital/plano): gerar plano 2h Seg-Sex, importar CSV com prévia editável, concluir, adiar e persistir
                    ctx_nic60 = browser.new_context(viewport={"width": 1280, "height": 800})
                    page = ctx_nic60.new_page()
                    attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                    enter_local_mode(page, base_url)

                    # Onboarding completo com Tribunais (120 min/dia, Seg-Sex)
                    page.goto(f"{base_url}/inicio-guiado/concurso", wait_until="networkidle")
                    page.get_by_role("button", name=re.compile("Tribunais", re.IGNORECASE)).click()
                    page.get_by_role("button", name="Continuar para rotina").click()
                    page.wait_for_url("**/inicio-guiado/rotina")
                    page.get_by_role("button", name="2h", exact=True).click()
                    page.get_by_role("button", name="Continuar para modo de uso").click()
                    page.wait_for_url("**/inicio-guiado/modo")
                    page.get_by_role("button", name="Começar 100% local agora").click()
                    page.wait_for_url("**/hoje")

                    page.goto(f"{base_url}/edital/plano", wait_until="networkidle")
                    page.get_by_role("heading", name="Plano semanal").wait_for()
                    page.get_by_text("Nenhum bloco planejado nesta semana").wait_for()
                    t37_empty_ov = check_world_overflow(page, "t37_empty")
                    assert_strict_world_copy(page, "t37_empty")
                    t37_light_h1 = measure_contrast(page, "h1")
                    assert (t37_light_h1["ratio"] or 0) >= 4.5, t37_light_h1

                    # Confirmar Dexie v6 ativo
                    nic60_db_ver = page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const req = indexedDB.open('guara_local_db');
                          req.onerror = () => reject(req.error);
                          req.onsuccess = () => {
                            const db = req.result;
                            const ver = db.version;
                            const hasStore = db.objectStoreNames.contains('study_blocks');
                            db.close();
                            resolve({ version: ver, hasStudyBlocks: hasStore });
                          };
                        })"""
                    )
                    assert nic60_db_ver["version"] == 140, nic60_db_ver
                    assert nic60_db_ver["hasStudyBlocks"] is True, nic60_db_ver

                    # Gerar plano automático (120 min/dia, Seg-Sex)
                    page.get_by_role("button", name="Gerar plano").click()
                    gen_dlg = page.get_by_role("dialog", name="Gerar plano semanal")
                    gen_dlg.wait_for()
                    week_start_iso = gen_dlg.locator("#generate-week-start").input_value()
                    gen_dlg.get_by_role("button", name="Confirmar geração").click()
                    page.get_by_test_id("weekly-plan-days").wait_for(timeout=10000)

                    # Verificar soma diária <= 120 min, apenas Seg-Sex (5 dias) e zero rótulo de dia nos títulos
                    generated_check = page.evaluate(
                        """() => {
                          const daySections = Array.from(document.querySelectorAll('[data-testid^="plan-day-section-"]'));
                          const dayTotals = {};
                          for (const section of daySections) {
                            const dateStr = section.getAttribute('data-testid').replace('plan-day-section-', '');
                            const mins = Array.from(section.querySelectorAll('[data-testid^="study-block-minutes-"]'))
                              .map((el) => parseInt(el.textContent || '0', 10));
                            dayTotals[dateStr] = mins.reduce((a, b) => a + b, 0);
                          }
                          const titles = Array.from(document.querySelectorAll('[data-testid^="study-block-title-"]'))
                            .map((el) => (el.textContent || '').trim());
                          return { dayTotals, titles };
                        }"""
                    )
                    assert len(generated_check["dayTotals"]) == 5, generated_check
                    for date_str, total_min in generated_check["dayTotals"].items():
                        assert total_min <= 120, (date_str, total_min)
                        # Verificar que não é sábado (5) nem domingo (6) em Python UTC
                        from datetime import datetime, timezone
                        dt = datetime.strptime(date_str, "%Y-%m-%d").replace(tzinfo=timezone.utc)
                        assert dt.weekday() < 5, f"Bloco em fim de semana: {date_str}"
                    weekday_regex = re.compile(
                        r"\b(segunda|ter[cç]a|quarta|quinta|sexta)-feira\b|\b(s[aá]bado|domingo)\b",
                        re.IGNORECASE,
                    )
                    for title in generated_check["titles"]:
                        assert not weekday_regex.search(title), f"Dia da semana no título: {title}"

                    # Importar CSV válido com prévia editável, editar 1 duração (45 -> 75) e confirmar
                    from datetime import datetime, timedelta, timezone
                    import_date = (
                        datetime.strptime(week_start_iso, "%Y-%m-%d").replace(tzinfo=timezone.utc)
                        + timedelta(days=2)
                    ).strftime("%Y-%m-%d")
                    page.get_by_role("button", name="Importar cronograma").click()
                    imp_dlg = page.get_by_role("dialog", name="Importar cronograma")
                    imp_dlg.wait_for()
                    csv_valid = (
                        "data,materia,topico,minutos\n"
                        f"{import_date},Direito Administrativo,Atos Administrativos,45"
                    )
                    imp_dlg.get_by_label("Ou cole as linhas abaixo").fill(csv_valid)
                    imp_dlg.get_by_role("button", name="Analisar cronograma").click()
                    imp_dlg.get_by_test_id("plan-import-preview").wait_for()
                    imp_dlg.get_by_label("Minutos da linha 1").fill("75")
                    imp_dlg.get_by_role("button", name="Confirmar importação").click()
                    imp_dlg.wait_for(state="detached", timeout=5000)
                    page.get_by_text("75 min").first.wait_for()

                    # Concluir 1 bloco e adiar 1 bloco
                    page.get_by_role("button", name=re.compile(r"^Concluir ")).first.click()
                    page.get_by_test_id("weekly-completed-count").filter(has_text="1 concluídos").wait_for()
                    page.get_by_role("button", name=re.compile(r"^Adiar ")).first.click()
                    page.get_by_test_id("study-plan-status").filter(has_text="movido para").wait_for()
                    page.locator('[data-testid^="study-block-postponed-badge-"]').first.wait_for()

                    summary_before_reload = {
                        "percent": page.get_by_test_id("weekly-plan-percent").inner_text(),
                        "minutes": page.get_by_test_id("weekly-plan-minutes").inner_text(),
                        "completed": page.get_by_test_id("weekly-completed-count").inner_text(),
                    }

                    # Recarregar e validar persistência real no IndexedDB
                    page.reload(wait_until="networkidle")
                    page.get_by_test_id("weekly-plan-days").wait_for()
                    assert page.get_by_test_id("weekly-plan-percent").inner_text() == summary_before_reload["percent"]
                    assert page.get_by_test_id("weekly-plan-minutes").inner_text() == summary_before_reload["minutes"]
                    assert page.get_by_test_id("weekly-completed-count").inner_text() == summary_before_reload["completed"]
                    assert page.locator('[data-testid^="study-block-postponed-badge-"]').count() >= 1
                    assert page.get_by_text("75 min").count() >= 1

                    # Tema escuro + overflow + AC-88
                    page.evaluate("() => { document.documentElement.dataset.theme = 'dark'; }")
                    page.wait_for_timeout(120)
                    t37_dark_h1 = measure_contrast(page, "h1")
                    assert (t37_dark_h1["ratio"] or 0) >= 4.5, t37_dark_h1
                    page.evaluate("() => { delete document.documentElement.dataset.theme; }")
                    t37_pop_ov = check_world_overflow(page, "t37_populated")
                    assert_strict_world_copy(page, "t37_populated")

                    # Regressao QA-011: garantir largura util dos titulos (pending e completed) sem colapso vertical no mobile
                    mobile_title_geometry: dict[str, dict[str, dict[str, int]]] = {}
                    assert (
                        page.evaluate(
                            "document.querySelectorAll('li article, li [data-slot=\"card\"]').length"
                        )
                        == 0
                    ), "Caixas aninhadas detectadas em StudyBlockRow"
                    for vp_width, min_title_w, max_title_h in (
                        (360, 200, 120),
                        (320, 180, 120),
                        (480, 260, 100),
                        (1280, 200, 80),
                    ):
                        page.set_viewport_size({"width": vp_width, "height": 800})
                        page.wait_for_timeout(100)
                        ov = max(0, page.evaluate("document.documentElement.scrollWidth") - vp_width)
                        assert ov == 0, f"Overflow {ov}px em T-37 ({vp_width}px)"
                        measured = page.evaluate(
                            """() => {
                              const out = {};
                              for (const status of ['pending', 'completed']) {
                                const row = document.querySelector(`[data-testid^="study-block-row-"][data-block-status="${status}"]`);
                                if (!row) continue;
                                const titleEl = row.querySelector('[data-testid^="study-block-title-"]');
                                if (!titleEl) continue;
                                const rr = row.getBoundingClientRect();
                                const tr = titleEl.getBoundingClientRect();
                                out[status] = {
                                  rowW: Math.round(rr.width),
                                  titleW: Math.round(tr.width),
                                  titleH: Math.round(tr.height),
                                  textLen: (titleEl.textContent || '').trim().length,
                                };
                              }
                              return out;
                            }"""
                        )
                        assert "pending" in measured and "completed" in measured, (vp_width, measured)
                        for status_key in ("pending", "completed"):
                            item = measured[status_key]
                            assert item["titleW"] >= min_title_w, (
                                f"QA-011 regressao em {vp_width}px ({status_key}): {item}"
                            )
                            assert item["titleH"] <= max_title_h, (
                                f"QA-011 colapso vertical em {vp_width}px ({status_key}): {item}"
                            )
                        mobile_title_geometry[str(vp_width)] = measured
                    page.set_viewport_size({"width": 1280, "height": 800})
                    page.wait_for_timeout(80)

                    results["scenarios"]["nic60_study_plan_happy"] = {
                        "status": "PASS",
                        "dexieVersion": nic60_db_ver["version"],
                        "generatedDays": len(generated_check["dayTotals"]),
                        "dayTotals": generated_check["dayTotals"],
                        "summaryAfterReload": summary_before_reload,
                        "contrastLightH1": t37_light_h1["ratio"],
                        "contrastDarkH1": t37_dark_h1["ratio"],
                        "overflowPx": {
                            "t37Empty": t37_empty_ov,
                            "t37Populated": t37_pop_ov,
                        },
                        "mobileTitleGeometry": mobile_title_geometry,
                    }
                    ctx_nic60.close()

                    # 21. NIC-60 matriz de erros (sem tópicos, CSV malformado/>200/fórmula, bloco manual inválido)
                    ctx_nic60_err = browser.new_context(viewport={"width": 1280, "height": 800})
                    page = ctx_nic60_err.new_page()
                    attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                    enter_local_mode(page, base_url)

                    # Criar concurso sem tópicos e 1 matéria para testar formulário manual
                    page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const req = indexedDB.open('guara_local_db');
                          req.onerror = () => reject(req.error);
                          req.onsuccess = () => {
                            const db = req.result;
                            const now = '2026-12-31T12:00:00.000Z';
                            const tx = db.transaction(['exam_profiles', 'app_settings', 'subjects'], 'readwrite');
                            tx.objectStore('exam_profiles').put({
                              id: 'exam-no-topics',
                              accountId: 'local',
                              createdAt: now,
                              updatedAt: now,
                              deletedAt: null,
                              revision: 1,
                              name: 'Concurso Vazio',
                              category: 'Geral',
                              questionFormat: 'a-e',
                              targetExam: 'Analista',
                              level: 'superior',
                              aiGuidelines: '',
                              radarArea: 'Geral',
                              radarKeywords: [],
                              status: 'active',
                            });
                            tx.objectStore('app_settings').put({
                              id: 'set-active-empty',
                              accountId: 'local',
                              createdAt: now,
                              updatedAt: now,
                              deletedAt: null,
                              revision: 1,
                              key: 'active_exam_profile',
                              value: 'exam-no-topics',
                            });
                            tx.objectStore('subjects').put({
                              id: 'subj-empty-test',
                              accountId: 'local',
                              createdAt: now,
                              updatedAt: now,
                              deletedAt: null,
                              revision: 1,
                              canonicalKey: 'portugues',
                              name: 'Língua Portuguesa',
                              weight: 'high',
                            });
                            tx.oncomplete = () => { db.close(); resolve(true); };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                        })"""
                    )

                    page.goto(f"{base_url}/edital/plano", wait_until="networkidle")
                    page.get_by_text("Nenhum bloco planejado nesta semana").wait_for()

                    # Erro 1: gerar plano sem tópicos
                    page.get_by_role("button", name="Gerar plano").click()
                    gen_err_dlg = page.get_by_role("dialog", name="Gerar plano semanal")
                    gen_err_dlg.wait_for()
                    gen_err_dlg.get_by_role("button", name="Confirmar geração").click()
                    gen_err_dlg.locator('[role="alert"]').first.wait_for()
                    assert gen_err_dlg.locator('[role="alert"]').count() == 1, "gen_no_topics"
                    err_no_topics = gen_err_dlg.locator('[role="alert"]').first.inner_text()
                    gen_err_dlg.get_by_role("button", name="Cancelar").click()

                    # Erro 2: CSV malformado, >200 linhas e fórmula suspeita
                    page.get_by_role("button", name="Importar cronograma").click()
                    imp_err_dlg = page.get_by_role("dialog", name="Importar cronograma")
                    imp_err_dlg.wait_for()

                    imp_err_dlg.get_by_label("Ou cole as linhas abaixo").fill("apenas,duas")
                    imp_err_dlg.get_by_role("button", name="Analisar cronograma").click()
                    imp_err_dlg.locator('[role="alert"]').first.wait_for()
                    assert imp_err_dlg.locator('[role="alert"]').count() == 1, "csv_malformed"
                    err_csv_malformed = imp_err_dlg.locator('[role="alert"]').first.inner_text()

                    many_lines = "\n".join(
                        ["2026-12-31,Língua Portuguesa,Crase,30"] * 201
                    )
                    imp_err_dlg.get_by_label("Ou cole as linhas abaixo").fill(many_lines)
                    imp_err_dlg.get_by_role("button", name="Analisar cronograma").click()
                    imp_err_dlg.locator('[role="alert"]').first.wait_for()
                    assert imp_err_dlg.locator('[role="alert"]').count() == 1, "csv_201"
                    err_csv_limit = imp_err_dlg.locator('[role="alert"]').first.inner_text()
                    assert "200" in err_csv_limit, err_csv_limit

                    imp_err_dlg.get_by_label("Ou cole as linhas abaixo").fill(
                        "2026-12-31,=SUM(A1:A2),Crase,60"
                    )
                    imp_err_dlg.get_by_role("button", name="Analisar cronograma").click()
                    imp_err_dlg.locator('[role="alert"]').first.wait_for()
                    assert imp_err_dlg.locator('[role="alert"]').count() == 1, "csv_formula"
                    imp_err_dlg.get_by_role("button", name="Confirmar importação").click()
                    assert imp_err_dlg.locator('[role="alert"]').count() == 1, "csv_formula_commit"
                    err_csv_formula = imp_err_dlg.locator('[role="alert"]').first.inner_text()
                    assert imp_err_dlg.get_by_text(err_csv_formula, exact=True).count() == 1, (
                        "Erro de formula CSV duplicado na previa"
                    )
                    imp_err_dlg.get_by_role("button", name="Cancelar").click()

                    # Erro 3: bloco manual título vazio e duração fora de 15..240
                    page.get_by_role("button", name="Adicionar bloco").click()
                    man_dlg = page.get_by_role("dialog", name="Adicionar bloco manual")
                    man_dlg.wait_for()
                    man_dlg.get_by_role("button", name="Salvar bloco").click()
                    man_dlg.locator('[role="alert"]').first.wait_for()
                    assert man_dlg.locator('[role="alert"]').count() == 1, "manual_empty_title"
                    err_manual_title = man_dlg.locator('[role="alert"]').first.inner_text()

                    man_dlg.get_by_label("Título do bloco").fill("Bloco inválido")
                    man_dlg.get_by_label("Duração (minutos)").fill("10")
                    man_dlg.get_by_role("button", name="Salvar bloco").click()
                    man_dlg.locator('[role="alert"]').first.wait_for()
                    assert man_dlg.locator('[role="alert"]').count() == 1, "manual_min_10"
                    err_manual_low = man_dlg.locator('[role="alert"]').first.inner_text()

                    man_dlg.get_by_label("Duração (minutos)").fill("300")
                    man_dlg.get_by_role("button", name="Salvar bloco").click()
                    man_dlg.locator('[role="alert"]').first.wait_for()
                    assert man_dlg.locator('[role="alert"]').count() == 1, "manual_max_300"
                    err_manual_high = man_dlg.locator('[role="alert"]').first.inner_text()
                    man_dlg.get_by_role("button", name="Cancelar").click()

                    nic60_err_count = page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const req = indexedDB.open('guara_local_db');
                          req.onerror = () => reject(req.error);
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction('study_blocks', 'readonly');
                            const all = tx.objectStore('study_blocks').getAll();
                            all.onsuccess = () => { db.close(); resolve(all.result.length); };
                            all.onerror = () => { db.close(); reject(all.error); };
                          };
                        })"""
                    )
                    assert nic60_err_count == 0, nic60_err_count
                    t37_err_ov = check_world_overflow(page, "t37_error_matrix")
                    assert_strict_world_copy(page, "t37_error_matrix")

                    results["scenarios"]["nic60_error_matrix"] = {
                        "status": "PASS",
                        "noTopicsError": err_no_topics,
                        "csvMalformedError": err_csv_malformed,
                        "csvLimitError": err_csv_limit,
                        "csvFormulaError": err_csv_formula,
                        "manualTitleError": err_manual_title,
                        "manualMinError": err_manual_low,
                        "manualMaxError": err_manual_high,
                        "studyBlocksCount": nic60_err_count,
                        "overflowPx": t37_err_ov,
                    }
                    ctx_nic60_err.close()

                    # 22. NIC-61 fluxo feliz (T-18 /hoje + G-06): auto-skip Revisões, retomada após reload, blocos de hoje, lançamento rápido e Fechamento do dia
                    ctx_nic61 = browser.new_context(viewport={"width": 1280, "height": 800})
                    page = ctx_nic61.new_page()
                    attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                    enter_local_mode(page, base_url)

                    # Onboarding completo com Tribunais (2h) -> redireciona para /hoje
                    page.goto(f"{base_url}/inicio-guiado/concurso", wait_until="networkidle")
                    page.get_by_role("button", name=re.compile("Tribunais", re.IGNORECASE)).click()
                    page.get_by_role("button", name="Continuar para rotina").click()
                    page.wait_for_url("**/inicio-guiado/rotina")
                    page.get_by_role("button", name="2h", exact=True).click()
                    page.get_by_role("button", name="Continuar para modo de uso").click()
                    page.wait_for_url("**/inicio-guiado/modo")
                    page.get_by_role("button", name="Começar 100% local agora").click()
                    page.wait_for_url("**/hoje")

                    page.get_by_role("heading", name="Hoje", exact=True).wait_for()
                    page.get_by_test_id("daily-trail-section").wait_for()
                    assert page.locator('[data-testid="daily-trail-section"] ol li').count() == 4
                    assert page.locator(".guara-tactile-primary").count() == 1
                    assert "Sem pendências" in page.get_by_test_id("trail-step-reviews").inner_text()
                    assert page.get_by_test_id("trail-step-micro_lesson").get_attribute("aria-current") == "step"

                    # Gerar plano semanal em /edital/plano e garantir ao menos 1 bloco pendente para hoje (UTC)
                    page.goto(f"{base_url}/edital/plano", wait_until="networkidle")
                    page.get_by_role("button", name="Gerar plano").click()
                    page.get_by_role("dialog", name="Gerar plano semanal").get_by_role("button", name="Confirmar geração").click()
                    page.get_by_test_id("weekly-plan-days").wait_for(timeout=10000)

                    page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const todayUtc = new Date().toISOString().slice(0, 10);
                          const nowIso = new Date().toISOString();
                          const req = indexedDB.open('guara_local_db');
                          req.onerror = () => reject(req.error);
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction(['app_settings', 'study_blocks'], 'readwrite');
                            const settingsReq = tx.objectStore('app_settings').getAll();
                            settingsReq.onsuccess = () => {
                              const activeRec = settingsReq.result.find((r) => r.key === 'active_exam_profile');
                              const examId = activeRec ? activeRec.value : null;
                              if (!examId) { db.close(); resolve(false); return; }
                              const blocksReq = tx.objectStore('study_blocks').getAll();
                              blocksReq.onsuccess = () => {
                                const hasToday = blocksReq.result.some(
                                  (b) => !b.deletedAt && b.accountId === 'local' && b.examProfileId === examId && b.plannedDate === todayUtc && b.status === 'pending'
                                );
                                if (!hasToday) {
                                  tx.objectStore('study_blocks').put({
                                    id: 'blk-nic61-today',
                                    accountId: 'local',
                                    createdAt: nowIso,
                                    updatedAt: nowIso,
                                    deletedAt: null,
                                    revision: 1,
                                    examProfileId: examId,
                                    subjectId: 'subj-nic61',
                                    title: 'Direito Constitucional: Princípios fundamentais',
                                    plannedDate: todayUtc,
                                    plannedMinutes: 45,
                                    weight: 'high',
                                    status: 'pending',
                                    source: 'generated_auto',
                                    orderIndex: 0,
                                  });
                                }
                              };
                            };
                            tx.oncomplete = () => { db.close(); resolve(true); };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                        })"""
                    )

                    page.goto(f"{base_url}/hoje", wait_until="networkidle")
                    page.locator('[data-testid^="today-block-row-"]').first.wait_for()
                    assert page.evaluate("document.querySelectorAll('li article, li [data-slot=\"card\"]').length") == 0

                    # Contraste claro/escuro + overflow e geometria mobile (360/320/480/1280)
                    t18_light_h1 = measure_contrast(page, "h1")
                    t18_light_hero_h2 = measure_contrast(page, '[data-testid="daily-trail-section"] h2')
                    assert (t18_light_h1["ratio"] or 0) >= 4.5, t18_light_h1
                    assert (t18_light_hero_h2["ratio"] or 0) >= 4.5, t18_light_hero_h2
                    page.evaluate("() => { document.documentElement.dataset.theme = 'dark'; }")
                    page.wait_for_timeout(120)
                    t18_dark_h1 = measure_contrast(page, "h1")
                    t18_dark_hero_h2 = measure_contrast(page, '[data-testid="daily-trail-section"] h2')
                    assert (t18_dark_h1["ratio"] or 0) >= 4.5, t18_dark_h1
                    assert (t18_dark_hero_h2["ratio"] or 0) >= 4.5, t18_dark_hero_h2
                    page.evaluate("() => { delete document.documentElement.dataset.theme; }")
                    assert_strict_world_copy(page, "t18_happy")

                    t18_mobile_geo: dict[str, dict[str, int]] = {}
                    for vp_w in (1280, 480, 360, 320):
                        page.set_viewport_size({"width": vp_w, "height": 800})
                        page.wait_for_timeout(100)
                        ov = max(0, page.evaluate("document.documentElement.scrollWidth") - vp_w)
                        assert ov == 0, f"Overflow {ov}px em /hoje ({vp_w}px)"
                        geo = page.evaluate(
                            """() => {
                              const row = document.querySelector('[data-testid^="today-block-row-"]');
                              const step = document.querySelector('[data-testid="trail-step-micro_lesson"]');
                              const rRect = row ? row.getBoundingClientRect() : null;
                              const sRect = step ? step.getBoundingClientRect() : null;
                              const tEl = row ? row.querySelector('span') : null;
                              const tRect = tEl ? tEl.getBoundingClientRect() : null;
                              return {
                                rowW: rRect ? Math.round(rRect.width) : 0,
                                titleW: tRect ? Math.round(tRect.width) : 0,
                                titleH: tRect ? Math.round(tRect.height) : 0,
                                stepW: sRect ? Math.round(sRect.width) : 0,
                              };
                            }"""
                        )
                        assert geo["stepW"] >= 140, (vp_w, geo)
                        assert geo["titleW"] >= 160 and geo["titleH"] <= 120, (vp_w, geo)
                        t18_mobile_geo[str(vp_w)] = {**geo, "overflowPx": ov}
                    page.set_viewport_size({"width": 1280, "height": 800})

                    # Concluir passo 2 e confirmar retomada após reload no passo 3
                    page.get_by_role("button", name="Concluir etapa").click()
                    page.wait_for_function(
                        "() => document.querySelector('[data-testid=\"trail-step-real_questions\"]')?.getAttribute('aria-current') === 'step'"
                    )
                    page.reload(wait_until="networkidle")
                    page.get_by_test_id("daily-trail-section").wait_for()
                    assert page.get_by_test_id("trail-step-real_questions").get_attribute("aria-current") == "step"

                    # Lançamento rápido em G-01 (Ctrl+K -> "30 24 adm") para popular resumo G-06
                    page.keyboard.press("Control+k")
                    ql_dlg = page.get_by_role("dialog", name="Ação rápida")
                    ql_dlg.wait_for()
                    ql_input = ql_dlg.locator("input").first
                    ql_input.fill("30 24 adm")
                    ql_input.press("Enter")
                    page.get_by_text("Sessão registrada: 24/30 em adm · +63 XP").wait_for()
                    page.keyboard.press("Escape")

                    # Concluir passo 3 -> avançar para 4. Fechar o dia e abrir G-06 via Continuar agora
                    page.get_by_role("button", name="Concluir etapa").click()
                    page.wait_for_function(
                        "() => document.querySelector('[data-testid=\"trail-step-close_day\"]')?.getAttribute('aria-current') === 'step'"
                    )
                    page.get_by_role("button", name="Continuar agora").click()
                    closing_dlg = page.get_by_role("dialog", name="Fechamento do dia")
                    closing_dlg.wait_for()
                    closing_text = closing_dlg.inner_text()
                    assert "24/30 (80%)" in closing_text, closing_text
                    assert "63 XP" in closing_text, closing_text
                    assert "1 dia" in closing_text, closing_text
                    assert "NaN" not in closing_text and "Infinity" not in closing_text
                    celeb_alt = closing_dlg.get_by_role("img").get_attribute("alt") or ""
                    assert 0 < len(celeb_alt) <= 125, celeb_alt
                    closing_dlg.get_by_role("button", name="Voltar para Hoje").click()
                    closing_dlg.wait_for(state="detached", timeout=5000)

                    # Concluir 1 bloco de hoje diretamente em T-18
                    blocks_before = page.locator('[data-testid^="today-block-row-"]').count()
                    page.locator('[data-testid^="today-block-row-"]').first.get_by_role("button", name=re.compile(r"^Concluir ")).click()
                    page.wait_for_function(
                        f"() => document.querySelectorAll('[data-testid^=\"today-block-row-\"]').length === {blocks_before - 1}"
                    )

                    results["scenarios"]["nic61_daily_trail_happy"] = {
                        "status": "PASS",
                        "autoSkippedReviews": True,
                        "resumedAfterReload": "real_questions",
                        "closingSummary": {"accuracy": "24/30 (80%)", "xp": "63 XP", "streak": "1 dia"},
                        "contrastLightH1": t18_light_h1["ratio"],
                        "contrastLightHeroH2": t18_light_hero_h2["ratio"],
                        "contrastDarkH1": t18_dark_h1["ratio"],
                        "contrastDarkHeroH2": t18_dark_hero_h2["ratio"],
                        "mobileGeometry": t18_mobile_geo,
                    }
                    ctx_nic61.close()

                    # 23. NIC-61 matriz de erros: sem concurso/blocos, JSON corrompido em daily_trail:*, G-06 com 0 sessões e /hoje/inexistente
                    ctx_nic61_err = browser.new_context(viewport={"width": 1280, "height": 800})
                    page = ctx_nic61_err.new_page()
                    attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                    enter_local_mode(page, base_url)

                    # Erro 1: /hoje sem concurso ativo -> estado vazio calmo + CTA claro
                    page.get_by_role("heading", name="Hoje", exact=True).wait_for()
                    page.get_by_test_id("today-empty-state").wait_for()
                    assert page.get_by_role("link", name="Configurar concurso").get_attribute("href") == "/inicio-guiado/concurso"
                    assert_strict_world_copy(page, "t18_empty_state")

                    # Erro 2: injetar concurso ativo + JSON corrompido em daily_trail:*
                    page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const todayUtc = new Date().toISOString().slice(0, 10);
                          const nowIso = new Date().toISOString();
                          const req = indexedDB.open('guara_local_db');
                          req.onerror = () => reject(req.error);
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction(['exam_profiles', 'app_settings'], 'readwrite');
                            tx.objectStore('exam_profiles').put({
                              id: 'exam-nic61-err',
                              accountId: 'local',
                              createdAt: nowIso,
                              updatedAt: nowIso,
                              deletedAt: null,
                              revision: 1,
                              name: 'Concurso Teste',
                              category: 'Geral',
                              questionFormat: 'a-e',
                              targetExam: 'Analista',
                              level: 'superior',
                              aiGuidelines: '',
                              radarArea: 'Geral',
                              radarKeywords: [],
                              status: 'active',
                            });
                            tx.objectStore('app_settings').put({
                              id: 'set-active-nic61',
                              accountId: 'local',
                              createdAt: nowIso,
                              updatedAt: nowIso,
                              deletedAt: null,
                              revision: 1,
                              key: 'active_exam_profile',
                              value: 'exam-nic61-err',
                            });
                            tx.objectStore('app_settings').put({
                              id: 'set-corrupt-trail',
                              accountId: 'local',
                              createdAt: nowIso,
                              updatedAt: nowIso,
                              deletedAt: null,
                              revision: 1,
                              key: `daily_trail:exam-nic61-err:${todayUtc}`,
                              value: '{corrompido',
                            });
                            tx.oncomplete = () => { db.close(); resolve(true); };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                        })"""
                    )

                    page.reload(wait_until="networkidle")
                    page.get_by_test_id("daily-trail-section").wait_for()
                    assert page.get_by_test_id("trail-step-micro_lesson").get_attribute("aria-current") == "step"
                    assert page.locator('[role="alert"]').count() == 0
                    page.get_by_test_id("today-blocks-empty").wait_for()

                    # Erro 3: currentStepKey desconhecido em app_settings -> fallback determinístico
                    page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const todayUtc = new Date().toISOString().slice(0, 10);
                          const nowIso = new Date().toISOString();
                          const req = indexedDB.open('guara_local_db');
                          req.onerror = () => reject(req.error);
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction('app_settings', 'readwrite');
                            tx.objectStore('app_settings').put({
                              id: 'set-corrupt-trail',
                              accountId: 'local',
                              createdAt: nowIso,
                              updatedAt: nowIso,
                              deletedAt: null,
                              revision: 2,
                              key: `daily_trail:exam-nic61-err:${todayUtc}`,
                              value: JSON.stringify({
                                accountId: 'local',
                                examProfileId: 'exam-nic61-err',
                                civilDate: todayUtc,
                                currentStepKey: 'invalido',
                                steps: [],
                              }),
                            });
                            tx.oncomplete = () => { db.close(); resolve(true); };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                        })"""
                    )
                    page.reload(wait_until="networkidle")
                    page.get_by_test_id("daily-trail-section").wait_for()
                    assert page.get_by_test_id("trail-step-micro_lesson").get_attribute("aria-current") == "step"
                    assert page.locator('[role="alert"]').count() == 0

                    # Erro 4: G-06 com 0 sessões -> 0 min, 0/0 (0%), 0 XP, 0 dias (sem NaN/Infinity)
                    page.get_by_role("button", name=re.compile(r"Fechar o dia", re.IGNORECASE)).click()
                    zero_dlg = page.get_by_role("dialog", name="Fechamento do dia")
                    zero_dlg.wait_for()
                    zero_text = zero_dlg.inner_text()
                    assert "0 min" in zero_text, zero_text
                    assert "0/0 (0%)" in zero_text, zero_text
                    assert "0 XP" in zero_text, zero_text
                    assert "0 dias" in zero_text, zero_text
                    assert "NaN" not in zero_text and "Infinity" not in zero_text
                    zero_dlg.get_by_role("button", name="Voltar para Hoje").click()
                    zero_dlg.wait_for(state="detached", timeout=5000)

                    t18_err_ov = check_world_overflow(page, "t18_error_matrix")

                    # Erro 5: /hoje/inexistente -> fallback limpo com retorno para /hoje
                    page.goto(f"{base_url}/hoje/inexistente", wait_until="networkidle")
                    page.get_by_role("heading", name="Página não encontrada").wait_for()
                    assert_strict_world_copy(page, "hoje_inexistente")
                    page.get_by_role("link", name="Ir para Hoje").first.click()
                    page.wait_for_url("**/hoje")
                    page.get_by_role("heading", name="Hoje", exact=True).wait_for()

                    results["scenarios"]["nic61_error_matrix"] = {
                        "status": "PASS",
                        "emptyStateShown": True,
                        "corruptJsonRecovered": True,
                        "invalidStepKeyRecovered": True,
                        "zeroSessionsClosingClean": True,
                        "unknownRouteFallback": True,
                        "overflowPx": t18_err_ov,
                    }
                    ctx_nic61_err.close()

                    # 24. NIC-62 fluxo feliz (T-20, T-23, T-24 Zen, split Material, reporte, Explicar melhor mockado e atalhos)
                    ctx_nic62 = browser.new_context(viewport={"width": 1280, "height": 800})
                    page = ctx_nic62.new_page()
                    attach_monitors(
                        page,
                        base_url,
                        console_errors,
                        page_errors,
                        external_requests,
                        allowed_mock_prefixes=("http://127.0.0.1:11434",),
                    )
                    page.route(
                        "http://127.0.0.1:11434/api/chat",
                        lambda route: route.fulfill(
                            status=200,
                            content_type="application/json",
                            body=json.dumps(
                                {
                                    "message": {
                                        "content": "A autoexecutoriedade exige previsão legal expressa ou situação de urgência."
                                    }
                                }
                            ),
                        ),
                    )
                    enter_local_mode(page, base_url)

                    # Onboarding completo com Tribunais (2h)
                    page.goto(f"{base_url}/inicio-guiado/concurso", wait_until="networkidle")
                    page.get_by_role("button", name=re.compile("Tribunais", re.IGNORECASE)).click()
                    page.get_by_role("button", name="Continuar para rotina").click()
                    page.wait_for_url("**/inicio-guiado/rotina")
                    page.get_by_role("button", name="2h", exact=True).click()
                    page.get_by_role("button", name="Continuar para modo de uso").click()
                    page.wait_for_url("**/inicio-guiado/modo")
                    page.get_by_role("button", name="Começar 100% local agora").click()
                    page.wait_for_url("**/hoje")

                    # Confirmar Dexie v7 e snapshot guara_pre_migration_v7 ou tabelas v7
                    nic62_db_ver = page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const req = indexedDB.open('guara_local_db');
                          req.onerror = () => reject(req.error);
                          req.onsuccess = () => {
                            const db = req.result;
                            const info = {
                              version: db.version,
                              hasAttempts: db.objectStoreNames.contains('question_attempts'),
                              hasReports: db.objectStoreNames.contains('question_reports'),
                            };
                            db.close();
                            resolve(info);
                          };
                        })"""
                    )
                    assert nic62_db_ver == {
                        "version": 140,
                        "hasAttempts": True,
                        "hasReports": True,
                    }, nic62_db_ver

                    # T-20 (/estudar)
                    page.goto(f"{base_url}/estudar", wait_until="networkidle")
                    page.get_by_role("heading", name="Estudar", exact=True).wait_for()
                    assert page.locator(".guara-tactile-primary").count() == 1
                    assert page.get_by_role("link", name="Resolver questões").get_attribute("href") == "/estudar/questoes"
                    t20_ov = check_world_overflow(page, "t20_hub")
                    assert_strict_world_copy(page, "t20_hub")

                    # Popular banco de provas reais (1 pacote ativo + 1 desativado), texto-base, blob WebP real e provedor Ollama mockado
                    seeded_asset_key = page.evaluate(
                        """async () => {
                          const nowIso = new Date().toISOString();
                          const canvas = document.createElement('canvas');
                          canvas.width = 48;
                          canvas.height = 32;
                          const ctx = canvas.getContext('2d');
                          ctx.fillStyle = '#b84418';
                          ctx.fillRect(0, 0, 48, 32);
                          const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.9));
                          const buffer = await blob.arrayBuffer();
                          const digest = await crypto.subtle.digest('SHA-256', buffer);
                          const sha256 = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
                          const objectKey = `${sha256}.webp`;

                          await new Promise((resolve, reject) => {
                            const req = indexedDB.open('guara_blob_objects_db', 1);
                            req.onupgradeneeded = () => {
                              const db = req.result;
                              if (!db.objectStoreNames.contains('blob_objects')) {
                                db.createObjectStore('blob_objects', { keyPath: 'objectKey' });
                              }
                            };
                            req.onerror = () => reject(req.error);
                            req.onsuccess = () => {
                              const db = req.result;
                              const tx = db.transaction('blob_objects', 'readwrite');
                              tx.objectStore('blob_objects').put({
                                objectKey,
                                mimeType: 'image/webp',
                                sizeBytes: buffer.byteLength,
                                sha256,
                                createdAt: nowIso,
                                bytes: buffer,
                              });
                              tx.oncomplete = () => { db.close(); resolve(true); };
                              tx.onerror = () => { db.close(); reject(tx.error); };
                            };
                          });

                          await new Promise((resolve, reject) => {
                            const req = indexedDB.open('guara_local_db');
                            req.onerror = () => reject(req.error);
                            req.onsuccess = () => {
                              const db = req.result;
                              const tx = db.transaction([
                                'app_settings', 'subjects', 'topics', 'exam_topic_links',
                                'exam_packages', 'shared_passages', 'question_assets',
                                'questions', 'ai_provider_configs', 'ai_task_routes'
                              ], 'readwrite');
                              const settingsReq = tx.objectStore('app_settings').getAll();
                              settingsReq.onsuccess = () => {
                                const activeRec = settingsReq.result.find((r) => r.key === 'active_exam_profile');
                                const examId = activeRec ? activeRec.value : 'exam-fallback';
                                tx.objectStore('subjects').put({
                                  id: 'subj-nic62', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                                  deletedAt: null, revision: 1, canonicalKey: 'direito-administrativo-nic62',
                                  name: 'Direito Administrativo', weight: 'high',
                                });
                                tx.objectStore('topics').put({
                                  id: 'top-nic62', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                                  deletedAt: null, revision: 1, subjectId: 'subj-nic62',
                                  canonicalKey: 'direito-administrativo-nic62:atos',
                                  name: 'Atos Administrativos', weight: 'high',
                                });
                                tx.objectStore('exam_topic_links').put({
                                  id: 'link-nic62', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                                  deletedAt: null, revision: 1, examProfileId: examId,
                                  subjectId: 'subj-nic62', topicId: 'top-nic62',
                                  canonicalKey: `${examId}:direito-administrativo-nic62:atos`,
                                  weight: 'high', decoupled: false,
                                  notes: 'Anotação inicial do tópico.',
                                  milestones: { theory: true, questions: false, review1: false, review2: false, review3: false },
                                });
                                tx.objectStore('exam_packages').put({
                                  id: 'pkg-nic62-on', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                                  deletedAt: null, revision: 1, title: 'TRF-3 Oficial 2025', board: 'FGV', year: 2025,
                                  agency: 'TRF-3', role: 'Analista', level: 'superior', format: 'multiple_choice_4',
                                  source: 'pdf_import', enabled: true, isRemovable: true, questionCount: 3,
                                });
                                tx.objectStore('exam_packages').put({
                                  id: 'pkg-nic62-off', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                                  deletedAt: null, revision: 1, title: 'Pacote Desativado', board: 'FCC', year: 2023,
                                  agency: 'TRT', role: 'Técnico', level: 'medio', format: 'multiple_choice_4',
                                  source: 'pdf_import', enabled: false, isRemovable: true, questionCount: 1,
                                });
                                tx.objectStore('shared_passages').put({
                                  id: 'pas-nic62', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                                  deletedAt: null, revision: 1, examPackageId: 'pkg-nic62-on',
                                  title: 'Texto de apoio', content: 'Considere a atuação da Administração Pública direta.',
                                  assetIds: [],
                                });
                                tx.objectStore('question_assets').put({
                                  id: 'asset-nic62', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                                  deletedAt: null, revision: 1, objectKey, mimeType: 'image/webp',
                                  sizeBytes: buffer.byteLength, byteSize: buffer.byteLength, width: 48, height: 32,
                                  altText: 'Diagrama de apoio da questão',
                                });
                                tx.objectStore('questions').put({
                                  id: 'q-nic62-1', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                                  deletedAt: null, revision: 1, examPackageId: 'pkg-nic62-on',
                                  sharedPassageId: 'pas-nic62', questionNumber: 1,
                                  statement: 'Assinale a alternativa correta sobre autoexecutoriedade.',
                                  alternatives: [
                                    { letter: 'A', text: 'Presente em todos os atos.' },
                                    { letter: 'B', text: 'Depende sempre de decisão judicial prévia.' },
                                    { letter: 'C', text: 'Decorre de previsão legal expressa ou urgência.' },
                                    { letter: 'D', text: 'Impede controle jurisdicional posterior.' },
                                  ],
                                  officialAnswer: 'C', answerStatus: 'valid', board: 'FGV', year: 2025,
                                  agency: 'TRF-3', role: 'Analista', subjectId: 'subj-nic62', topicId: 'top-nic62',
                                  assetIds: ['asset-nic62'], contentHash: '1'.repeat(64), origin: 'real_exam',
                                });
                                tx.objectStore('questions').put({
                                  id: 'q-nic62-2', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                                  deletedAt: null, revision: 1, examPackageId: 'pkg-nic62-on',
                                  questionNumber: 2,
                                  statement: 'A presunção de legitimidade dos atos admite prova em contrário.',
                                  alternatives: [
                                    { letter: 'C_TF', text: 'Certo' },
                                    { letter: 'E_TF', text: 'Errado' },
                                  ],
                                  officialAnswer: 'C_TF', answerStatus: 'valid', board: 'FGV', year: 2025,
                                  agency: 'TRF-3', role: 'Analista', subjectId: 'subj-nic62', topicId: 'top-nic62',
                                  assetIds: [], contentHash: '2'.repeat(64), origin: 'real_exam',
                                });
                                tx.objectStore('questions').put({
                                  id: 'q-nic62-3', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                                  deletedAt: null, revision: 1, examPackageId: 'pkg-nic62-on',
                                  questionNumber: 3,
                                  statement: 'Questão oficialmente anulada pela banca após recursos.',
                                  alternatives: [
                                    { letter: 'A', text: 'Opção A.' },
                                    { letter: 'B', text: 'Opção B.' },
                                  ],
                                  answerStatus: 'annulled', board: 'FGV', year: 2025,
                                  agency: 'TRF-3', role: 'Analista', subjectId: 'subj-nic62', topicId: 'top-nic62',
                                  assetIds: [], contentHash: '3'.repeat(64), origin: 'real_exam',
                                });
                                tx.objectStore('questions').put({
                                  id: 'q-nic62-disabled', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                                  deletedAt: null, revision: 1, examPackageId: 'pkg-nic62-off',
                                  questionNumber: 4, statement: 'Questão de pacote desativado.',
                                  alternatives: [{ letter: 'A', text: 'A' }, { letter: 'B', text: 'B' }],
                                  officialAnswer: 'A', answerStatus: 'valid', board: 'FCC', year: 2023,
                                  agency: 'TRT', role: 'Técnico', assetIds: [], contentHash: '4'.repeat(64), origin: 'real_exam',
                                });
                                tx.objectStore('questions').put({
                                  id: 'q-nic62-synth', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                                  deletedAt: null, revision: 1, examPackageId: 'pkg-nic62-on',
                                  questionNumber: 5, statement: 'Item não real que deve ser ignorado.',
                                  alternatives: [{ letter: 'A', text: 'A' }, { letter: 'B', text: 'B' }],
                                  officialAnswer: 'A', answerStatus: 'valid', board: 'FGV', year: 2025,
                                  agency: 'TRF-3', role: 'Analista', assetIds: [], contentHash: '5'.repeat(64), origin: 'learning_fixation',
                                });
                                tx.objectStore('ai_provider_configs').put({
                                  id: 'prov-ollama-nic62', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                                  deletedAt: null, revision: 1, name: 'Ollama Local', kind: 'ollama',
                                  baseUrl: 'http://127.0.0.1:11434', models: ['llama3'], enabled: true,
                                  hasSecret: false, persistSecretOptIn: false, timeoutMs: 10000,
                                });
                                tx.objectStore('ai_task_routes').put({
                                  id: 'route-explain-nic62', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                                  deletedAt: null, revision: 1, taskKey: 'explain_more',
                                  primaryProviderId: 'prov-ollama-nic62', primaryModel: 'llama3', fallbackChain: [],
                                });
                              };
                              tx.oncomplete = () => { db.close(); resolve(true); };
                              tx.onerror = () => { db.close(); reject(tx.error); };
                            };
                          });
                          return objectKey;
                        }"""
                    )

                    # T-23 (/estudar/questoes): somente as 3 questões reais de pacote ativo aparecem
                    page.goto(f"{base_url}/estudar/questoes", wait_until="networkidle")
                    page.get_by_role("heading", name="Questões", exact=True).wait_for()
                    page.get_by_text("3 questões prontas para esta sessão").wait_for()
                    assert page.locator(".guara-tactile-primary").count() == 1
                    t23_ov = check_world_overflow(page, "t23_filters")
                    assert_strict_world_copy(page, "t23_filters")

                    page.get_by_role("button", name="Iniciar sessão").click()
                    page.wait_for_url("**/estudar/questoes/sessao")
                    page.get_by_test_id("question-official-origin").wait_for()

                    # Verificar Modo Foco Zen (sidebar oculta e exatamente 1 cronômetro)
                    assert page.locator("aside.guara-sidebar").count() == 0
                    assert page.locator('[data-testid="zen-timer"]').count() == 1
                    assert page.locator(".guara-tactile-primary").count() == 1
                    assert "FGV · 2025 · TRF-3 · Analista" in page.get_by_test_id("question-official-origin").inner_text()
                    page.get_by_text("Considere a atuação da Administração Pública direta.").wait_for()
                    img_ok = page.wait_for_function(
                        "() => { const img = document.querySelector('figure img'); return Boolean(img && img.complete && img.naturalWidth > 0); }",
                        timeout=10000,
                    )
                    assert img_ok is not None

                    # Riscar B, responder C via teclado, confirmar com Enter e recarregar para validar persistência
                    page.get_by_role("button", name="Riscar alternativa B").click()
                    assert page.get_by_role("button", name="Riscar alternativa B").get_attribute("aria-pressed") == "true"
                    page.keyboard.press("c")
                    page.wait_for_function(
                        "() => document.querySelector('button[aria-label^=\"Alternativa C:\"]')?.getAttribute('aria-pressed') === 'true'"
                    )
                    page.keyboard.press("Enter")
                    page.get_by_test_id("question-feedback-banner").wait_for()
                    assert "Resposta correta." in page.get_by_test_id("question-feedback-banner").inner_text()

                    page.reload(wait_until="networkidle")
                    page.get_by_test_id("question-feedback-banner").wait_for()
                    assert "Resposta correta." in page.get_by_test_id("question-feedback-banner").inner_text()

                    # Split Material real no desktop (1280px) lado a lado
                    page.get_by_test_id("zen-material-toggle").click()
                    split_panel = page.get_by_test_id("material-split-panel")
                    split_panel.wait_for()
                    split_geo = page.evaluate(
                        """() => {
                          const art = document.querySelector('[data-testid="questions-zen-layout"] article').getBoundingClientRect();
                          const mat = document.querySelector('[data-testid="material-split-panel"]').getBoundingClientRect();
                          return { artRight: Math.round(art.right), matLeft: Math.round(mat.left), matW: Math.round(mat.width) };
                        }"""
                    )
                    assert split_geo["matLeft"] >= split_geo["artRight"] - 2 and split_geo["matW"] >= 200, split_geo

                    # Contraste claro/escuro + overflow em 1280/480/360/320 px
                    t24_light_h1 = measure_contrast(page, "h1")
                    assert (t24_light_h1["ratio"] or 0) >= 4.5, t24_light_h1
                    page.evaluate("() => { document.documentElement.dataset.theme = 'dark'; }")
                    page.wait_for_timeout(120)
                    t24_dark_h1 = measure_contrast(page, "h1")
                    assert (t24_dark_h1["ratio"] or 0) >= 4.5, t24_dark_h1
                    page.evaluate("() => { delete document.documentElement.dataset.theme; }")
                    assert_strict_world_copy(page, "t24_zen_split")

                    t24_ov = check_world_overflow(page, "t24_zen_split")
                    # Mobile 360px: Material abre como Sheet drawer
                    page.set_viewport_size({"width": 360, "height": 800})
                    page.wait_for_timeout(120)
                    page.get_by_test_id("material-sheet-drawer").wait_for()
                    ov_mobile_sheet = max(0, page.evaluate("document.documentElement.scrollWidth") - 360)
                    assert ov_mobile_sheet == 0, ov_mobile_sheet
                    page.get_by_role("button", name="Fechar painel").click()
                    page.set_viewport_size({"width": 1280, "height": 800})
                    page.wait_for_timeout(120)

                    # Reportar questão com motivo válido e conferir persistência
                    page.get_by_role("button", name="Reportar questão").click()
                    rep_dlg = page.get_by_role("dialog", name="Reportar questão")
                    rep_dlg.wait_for()
                    assert rep_dlg.get_by_role("radio").count() == 4
                    rep_dlg.get_by_label("Fora do tópico / edital").click()
                    rep_dlg.get_by_label("Observações adicionais (opcional)").fill("Checar aderência ao edital.")
                    rep_dlg.get_by_role("button", name="Enviar reporte").click()
                    rep_dlg.wait_for(state="detached", timeout=5000)

                    # Explicar melhor com mock local Ollama sem sair da questão
                    page.get_by_role("button", name="Explicar melhor").click()
                    page.get_by_test_id("explain-more-panel").get_by_text(
                        "A autoexecutoriedade exige previsão legal expressa ou situação de urgência."
                    ).wait_for(timeout=10000)

                    # Avançar para q2 (Certo/Errado) e q3 (anulada) até o resumo
                    page.get_by_role("button", name="Próxima questão").click()
                    page.get_by_text("Questão 2 de 3").wait_for()
                    page.keyboard.press("c")
                    page.keyboard.press("Enter")
                    page.get_by_test_id("question-feedback-banner").wait_for()
                    page.get_by_role("button", name="Próxima questão").click()
                    page.get_by_text("Questão 3 de 3").wait_for()
                    page.get_by_text("Questão anulada pela banca").first.wait_for()
                    page.get_by_role("button", name="Finalizar sessão").click()
                    sum_text = page.get_by_test_id("question-session-summary").inner_text()
                    assert "100%" in sum_text and "NaN" not in sum_text and "Infinity" not in sum_text

                    nic62_db_checks = page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const req = indexedDB.open('guara_local_db');
                          req.onerror = () => reject(req.error);
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction(['question_attempts', 'question_reports'], 'readonly');
                            const aReq = tx.objectStore('question_attempts').getAll();
                            const rReq = tx.objectStore('question_reports').getAll();
                            tx.oncomplete = () => {
                              const attempts = aReq.result;
                              const q3 = attempts.find((a) => a.questionId === 'q-nic62-3');
                              db.close();
                              resolve({
                                attemptsCount: attempts.length,
                                q3IsCorrect: q3 ? q3.isCorrect : 'missing',
                                reportsCount: rReq.result.length,
                              });
                            };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                        })"""
                    )
                    assert nic62_db_checks == {
                        "attemptsCount": 3,
                        "q3IsCorrect": None,
                        "reportsCount": 1,
                    }, nic62_db_checks

                    results["scenarios"]["nic62_questions_zen_happy"] = {
                        "status": "PASS",
                        "dexieVersion": nic62_db_ver["version"],
                        "assetKey": seeded_asset_key,
                        "splitGeometry": split_geo,
                        "dbChecks": nic62_db_checks,
                        "contrastLightH1": t24_light_h1["ratio"],
                        "contrastDarkH1": t24_dark_h1["ratio"],
                        "overflowPx": {
                            "t20": t20_ov,
                            "t23": t23_ov,
                            "t24Split": t24_ov,
                            "t24MobileSheet": ov_mobile_sheet,
                        },
                    }
                    ctx_nic62.close()

                    # 25. NIC-62 matriz de erros (banco/filtros vazios, fallback Explicar melhor, reporte inválido, atalhos bloqueados em textarea, anulada sem NaN%)
                    ctx_nic62_err = browser.new_context(viewport={"width": 1280, "height": 800})
                    page = ctx_nic62_err.new_page()
                    attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                    enter_local_mode(page, base_url)

                    # Erro 1: banco vazio em T-23 e acesso direto a T-24
                    page.goto(f"{base_url}/estudar/questoes", wait_until="networkidle")
                    page.get_by_test_id("questions-filter-empty").wait_for()
                    assert page.get_by_role("link", name="Importar PDF de prova").get_attribute("href") == "/edital/provas/importar-pdf"
                    page.goto(f"{base_url}/estudar/questoes/sessao", wait_until="networkidle")
                    page.get_by_role("heading", name="Nenhuma sessão ativa").wait_for()
                    assert_strict_world_copy(page, "t24_empty")

                    # Seed concurso + 1 questão válida + 1 anulada (sem provedor IA)
                    page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const nowIso = new Date().toISOString();
                          const req = indexedDB.open('guara_local_db');
                          req.onerror = () => reject(req.error);
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction(['exam_profiles', 'app_settings', 'exam_packages', 'questions'], 'readwrite');
                            tx.objectStore('exam_profiles').put({
                              id: 'exam-nic62-err', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, name: 'Concurso Erros', category: 'Geral',
                              questionFormat: 'a-e', targetExam: 'Analista', level: 'superior',
                              aiGuidelines: '', radarArea: 'Geral', radarKeywords: [], status: 'active',
                            });
                            tx.objectStore('app_settings').put({
                              id: 'set-active-nic62-err', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, key: 'active_exam_profile', value: 'exam-nic62-err',
                            });
                            tx.objectStore('exam_packages').put({
                              id: 'pkg-err-1', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, title: 'Pacote Erros', board: 'FGV', year: 2025,
                              agency: 'TRF', role: 'Analista', level: 'superior', format: 'multiple_choice_4',
                              source: 'pdf_import', enabled: true, isRemovable: true, questionCount: 2,
                            });
                            tx.objectStore('questions').put({
                              id: 'q-err-1', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, examPackageId: 'pkg-err-1', questionNumber: 1,
                              statement: 'Questão para validar erros de reporte, atalhos e IA offline.',
                              alternatives: [
                                { letter: 'A', text: 'Primeira alternativa.' },
                                { letter: 'B', text: 'Segunda alternativa.' },
                                { letter: 'C', text: 'Terceira alternativa.' },
                              ],
                              officialAnswer: 'B', answerStatus: 'valid', board: 'FGV', year: 2025,
                              agency: 'TRF', role: 'Analista', assetIds: [], contentHash: '7'.repeat(64), origin: 'real_exam',
                            });
                            tx.objectStore('questions').put({
                              id: 'q-err-2', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, examPackageId: 'pkg-err-1', questionNumber: 2,
                              statement: 'Questão anulada sem gabarito.',
                              alternatives: [
                                { letter: 'A', text: 'Opção A.' },
                                { letter: 'B', text: 'Opção B.' },
                              ],
                              answerStatus: 'annulled', board: 'FGV', year: 2025,
                              agency: 'TRF', role: 'Analista', assetIds: [], contentHash: '8'.repeat(64), origin: 'real_exam',
                            });
                            tx.oncomplete = () => { db.close(); resolve(true); };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                        })"""
                    )

                    # Erro 2: filtro Reforço sem itens -> G-04 limpo
                    page.goto(f"{base_url}/estudar/questoes", wait_until="networkidle")
                    page.get_by_role("button", name="Reforço").click()
                    page.get_by_test_id("questions-filter-empty").wait_for()
                    page.get_by_role("button", name="Usar sessão ponderada").click()
                    page.get_by_role("button", name="Iniciar sessão").click()
                    page.wait_for_url("**/estudar/questoes/sessao")
                    page.get_by_test_id("question-official-origin").wait_for()

                    # Erro 3: Explicar melhor sem provedor IA mantém questão, riscada e cronômetro intactos
                    page.get_by_role("button", name="Riscar alternativa B").click()
                    timer_before = page.get_by_test_id("zen-timer").inner_text()
                    page.get_by_role("button", name="Explicar melhor").click()
                    explain_cfg_link = page.get_by_test_id("explain-more-panel").get_by_role("link", name="Configurar IA")
                    explain_cfg_link.wait_for()
                    assert explain_cfg_link.get_attribute("href") == "/config/ia"
                    assert page.get_by_role("button", name="Riscar alternativa B").get_attribute("aria-pressed") == "true"
                    assert page.locator('[data-testid="zen-timer"]').count() == 1
                    assert timer_before != ""

                    # Erro 4 & 5: Reportar sem motivo (role="alert" único) e atalhos inativos dentro do textarea
                    page.get_by_role("button", name="Reportar questão").click()
                    err_dlg = page.get_by_role("dialog", name="Reportar questão")
                    err_dlg.wait_for()
                    ta = err_dlg.get_by_label("Observações adicionais (opcional)")
                    ta.click()
                    ta.type("ace")
                    ta.press("Enter")
                    err_dlg.get_by_role("button", name="Enviar reporte").click()
                    err_dlg.locator('[role="alert"]').first.wait_for()
                    assert err_dlg.locator('[role="alert"]').count() == 1
                    err_dlg.get_by_role("button", name="Cancelar").click()
                    err_dlg.wait_for(state="detached", timeout=5000)

                    # Confirmar que digitar 'a', 'c', 'e', Enter no textarea NÃO selecionou nada nem avançou
                    assert page.get_by_test_id("question-progress-label").inner_text() == "Questão 1 de 2"
                    assert page.locator('button[aria-label^="Alternativa "][aria-pressed="true"]').count() == 0

                    # Verificar 0 reportes gravados e avançar para anulada sem NaN%
                    rep_count = page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const req = indexedDB.open('guara_local_db');
                          req.onerror = () => reject(req.error);
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction('question_reports', 'readonly');
                            const all = tx.objectStore('question_reports').getAll();
                            all.onsuccess = () => { db.close(); resolve(all.result.length); };
                          };
                        })"""
                    )
                    assert rep_count == 0, rep_count

                    page.keyboard.press("b")
                    page.keyboard.press("Enter")
                    page.get_by_test_id("question-feedback-banner").wait_for()
                    page.get_by_role("button", name="Próxima questão").click()
                    page.get_by_text("Questão anulada pela banca").first.wait_for()
                    t24_err_ov = check_world_overflow(page, "t24_error_matrix")
                    assert_strict_world_copy(page, "t24_error_matrix")
                    page.get_by_role("button", name="Finalizar sessão").click()
                    err_sum = page.get_by_test_id("question-session-summary").inner_text()
                    assert "NaN" not in err_sum and "Infinity" not in err_sum

                    results["scenarios"]["nic62_error_matrix"] = {
                        "status": "PASS",
                        "emptyStateClean": True,
                        "reinforcementEmptyClean": True,
                        "explainFallbackPreservedState": True,
                        "singleAlertInvalidReport": True,
                        "shortcutsBlockedInTextarea": True,
                        "annulledNoNan": True,
                        "overflowPx": t24_err_ov,
                    }
                    ctx_nic62_err.close()

                    # 26. NIC-63 fluxo feliz (Revisão Expressa 5 min Zen + Reta Final auto e manual em T-18/T-20/T-23/T-24)
                    from datetime import datetime, timedelta, timezone
                    today_utc = datetime.now(timezone.utc).date()
                    date_plus_10 = (today_utc + timedelta(days=10)).isoformat()
                    date_plus_40 = (today_utc + timedelta(days=40)).isoformat()
                    date_minus_2 = (today_utc - timedelta(days=2)).isoformat()

                    ctx_nic63 = browser.new_context(viewport={"width": 1280, "height": 800})
                    page = ctx_nic63.new_page()
                    attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                    enter_local_mode(page, base_url)

                    # Seed concurso a 10 dias + 12 questões reais + 1 pacote off + 1 item não real
                    page.evaluate(
                        """({ examDate }) => new Promise((resolve, reject) => {
                          const nowIso = new Date().toISOString();
                          const req = indexedDB.open('guara_local_db');
                          req.onerror = () => reject(req.error);
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction([
                              'exam_profiles', 'app_settings', 'subjects', 'topics',
                              'exam_topic_links', 'exam_packages', 'questions'
                            ], 'readwrite');
                            tx.objectStore('exam_profiles').put({
                              id: 'exam-nic63', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, name: 'TRF-4 Reta Final', category: 'Tribunais',
                              questionFormat: 'a-e', targetExam: 'Analista', level: 'superior',
                              aiGuidelines: '', radarArea: 'Tribunais', radarKeywords: [],
                              examDate, status: 'active',
                            });
                            tx.objectStore('app_settings').put({
                              id: 'set-active-nic63', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, key: 'active_exam_profile', value: 'exam-nic63',
                            });
                            tx.objectStore('subjects').put({
                              id: 'subj-nic63-high', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, canonicalKey: 'dir-adm-nic63',
                              name: 'Direito Administrativo', weight: 'high',
                            });
                            tx.objectStore('topics').put({
                              id: 'top-nic63-high', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, subjectId: 'subj-nic63-high',
                              canonicalKey: 'dir-adm-nic63:principios', name: 'Princípios', weight: 'high',
                            });
                            tx.objectStore('exam_topic_links').put({
                              id: 'link-nic63-high', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, examProfileId: 'exam-nic63',
                              subjectId: 'subj-nic63-high', topicId: 'top-nic63-high',
                              canonicalKey: 'exam-nic63:dir-adm-nic63:principios', weight: 'high',
                              decoupled: false, notes: 'Atenção à publicidade.',
                              milestones: { theory: true, questions: false, review1: false, review2: false, review3: false },
                            });
                            tx.objectStore('exam_packages').put({
                              id: 'pkg-nic63-on', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, title: 'TRF-4 2025', board: 'FCC', year: 2025,
                              agency: 'TRF-4', role: 'Analista', level: 'superior', format: 'multiple_choice_4',
                              source: 'pdf_import', enabled: true, isRemovable: true, questionCount: 12,
                            });
                            tx.objectStore('exam_packages').put({
                              id: 'pkg-nic63-off', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, title: 'Pacote Off', board: 'FGV', year: 2022,
                              agency: 'TRT', role: 'Técnico', level: 'medio', format: 'multiple_choice_4',
                              source: 'pdf_import', enabled: false, isRemovable: true, questionCount: 1,
                            });
                            for (let i = 1; i <= 12; i += 1) {
                              tx.objectStore('questions').put({
                                id: `q-nic63-${i}`, accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                                deletedAt: null, revision: 1, examPackageId: 'pkg-nic63-on',
                                questionNumber: i,
                                statement: `Questão prioritária número ${i} sobre princípios administrativos.`,
                                alternatives: [
                                  { letter: 'A', text: 'Alternativa correta.' },
                                  { letter: 'B', text: 'Alternativa incorreta.' },
                                ],
                                officialAnswer: 'A', answerStatus: 'valid', board: 'FCC', year: 2025,
                                agency: 'TRF-4', role: 'Analista', subjectId: 'subj-nic63-high',
                                topicId: 'top-nic63-high', assetIds: [],
                                contentHash: String(i).padStart(64, 'a'), origin: 'real_exam',
                              });
                            }
                            tx.objectStore('questions').put({
                              id: 'q-nic63-disabled', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, examPackageId: 'pkg-nic63-off',
                              questionNumber: 13, statement: 'Questão desativada.',
                              alternatives: [{ letter: 'A', text: 'A' }, { letter: 'B', text: 'B' }],
                              officialAnswer: 'A', answerStatus: 'valid', board: 'FGV', year: 2022,
                              agency: 'TRT', role: 'Técnico', assetIds: [], contentHash: 'f'.repeat(64),
                              origin: 'real_exam',
                            });
                            tx.objectStore('questions').put({
                              id: 'q-nic63-synth', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, examPackageId: 'pkg-nic63-on',
                              questionNumber: 14, statement: 'Item sintético ignorado.',
                              alternatives: [{ letter: 'A', text: 'A' }, { letter: 'B', text: 'B' }],
                              officialAnswer: 'A', answerStatus: 'valid', board: 'FCC', year: 2025,
                              agency: 'TRF-4', role: 'Analista', assetIds: [], contentHash: 'e'.repeat(64),
                              origin: 'learning_fixation',
                            });
                            tx.oncomplete = () => { db.close(); resolve(true); };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                        })""",
                        {"examDate": date_plus_10},
                    )

                    # Reta Final automática (<= 15 dias) em Hoje (T-18), Estudar (T-20) e Questões (T-23)
                    page.goto(f"{base_url}/hoje", wait_until="networkidle")
                    t18_badge = page.get_by_test_id("final-sprint-badge")
                    t18_badge.wait_for()
                    assert "Reta Final · 10 dias" in t18_badge.inner_text()
                    t18_sprint_light = measure_contrast(page, '[data-testid="final-sprint-badge"]')
                    assert (t18_sprint_light["ratio"] or 0) >= 4.5, t18_sprint_light
                    page.evaluate("() => { document.documentElement.dataset.theme = 'dark'; }")
                    page.wait_for_timeout(120)
                    t18_sprint_dark = measure_contrast(page, '[data-testid="final-sprint-badge"]')
                    assert (t18_sprint_dark["ratio"] or 0) >= 4.5, t18_sprint_dark
                    page.evaluate("() => { delete document.documentElement.dataset.theme; }")
                    t18_sprint_ov = check_world_overflow(page, "nic63_t18_auto")
                    assert_strict_world_copy(page, "nic63_t18_auto")

                    page.goto(f"{base_url}/estudar", wait_until="networkidle")
                    assert "Reta Final · 10 dias" in page.get_by_test_id("final-sprint-badge").inner_text()
                    assert_strict_world_copy(page, "nic63_t20_auto")

                    page.goto(f"{base_url}/estudar/questoes", wait_until="networkidle")
                    assert "Reta Final · 10 dias" in page.get_by_test_id("final-sprint-badge").inner_text()

                    # Concurso a 40 dias: testar toggle manual ON -> reload -> /hoje -> OFF
                    page.evaluate(
                        """({ examDate }) => new Promise((resolve, reject) => {
                          const req = indexedDB.open('guara_local_db');
                          req.onerror = () => reject(req.error);
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction('exam_profiles', 'readwrite');
                            const getReq = tx.objectStore('exam_profiles').get('exam-nic63');
                            getReq.onsuccess = () => {
                              tx.objectStore('exam_profiles').put({ ...getReq.result, examDate });
                            };
                            tx.oncomplete = () => { db.close(); resolve(true); };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                        })""",
                        {"examDate": date_plus_40},
                    )
                    page.reload(wait_until="networkidle")
                    assert page.locator('[data-testid="final-sprint-badge"]').count() == 0
                    sprint_sw = page.get_by_role("switch", name="Ativar Reta Final manualmente")
                    assert sprint_sw.get_attribute("aria-checked") == "false"
                    sprint_sw.click()
                    page.get_by_text("Reta Final ativada manualmente").wait_for()
                    assert sprint_sw.get_attribute("aria-checked") == "true"

                    page.reload(wait_until="networkidle")
                    assert page.get_by_role("switch", name="Ativar Reta Final manualmente").get_attribute("aria-checked") == "true"
                    page.get_by_text("Reta Final ativada manualmente").wait_for()

                    page.goto(f"{base_url}/hoje", wait_until="networkidle")
                    assert "Reta Final (manual)" in page.get_by_test_id("final-sprint-badge").inner_text()

                    page.goto(f"{base_url}/estudar/questoes", wait_until="networkidle")
                    page.get_by_role("switch", name="Ativar Reta Final manualmente").click()
                    page.wait_for_function(
                        "() => document.querySelector('[role=\"switch\"]')?.getAttribute('aria-checked') === 'false'"
                    )
                    assert page.locator('[data-testid="final-sprint-badge"]').count() == 0

                    # Iniciar Revisão Expressa (5 min): teto 10 questões reais
                    page.get_by_role("button", name="Revisão Expressa (5 min)").click()
                    page.get_by_text("10 questões prontas para esta sessão").wait_for()
                    assert page.locator(".guara-tactile-primary").count() == 1
                    t23_express_ov = check_world_overflow(page, "nic63_t23_express")
                    assert_strict_world_copy(page, "nic63_t23_express")
                    page.get_by_role("button", name="Iniciar Revisão 5 min").click()
                    page.wait_for_url("**/estudar/questoes/sessao")
                    page.get_by_test_id("question-official-origin").wait_for()

                    # Exatamente 1 cronômetro regressivo, sidebar oculta, aria-live="off"
                    assert page.locator("aside.guara-sidebar").count() == 0
                    assert page.locator('[data-testid="zen-timer"]').count() == 1
                    timer_el = page.get_by_test_id("zen-timer")
                    assert timer_el.get_attribute("data-timer-mode") == "countdown"
                    assert timer_el.get_attribute("aria-live") == "off"
                    assert page.locator(".guara-tactile-primary").count() == 1
                    t_start = timer_el.inner_text()
                    assert t_start in ("05:00", "04:59", "04:58"), t_start

                    # Responder q1 e pausar -> congelado -> retomar
                    page.keyboard.press("a")
                    page.keyboard.press("Enter")
                    page.get_by_test_id("question-feedback-banner").wait_for()

                    page.get_by_role("button", name="Pausar cronômetro").click()
                    page.get_by_role("button", name="Retomar cronômetro").wait_for()
                    page.wait_for_timeout(350)
                    t_paused = timer_el.inner_text()
                    page.wait_for_timeout(1500)
                    assert timer_el.inner_text() == t_paused, (t_paused, timer_el.inner_text())
                    page.get_by_role("button", name="Retomar cronômetro").click()

                    t24_express_ov = check_world_overflow(page, "nic63_t24_express")
                    assert_strict_world_copy(page, "nic63_t24_express")

                    # Confirmar diálogo de saída: Continuar revisão mantém na sessão
                    page.get_by_role("button", name="Sair").click()
                    exit_dlg = page.get_by_role("dialog", name="Sair da Revisão Expressa?")
                    exit_dlg.wait_for()
                    exit_dlg.get_by_role("button", name="Continuar revisão").click()
                    exit_dlg.wait_for(state="detached", timeout=5000)

                    # Simular expiração via targetEndAtMs passado e recarregar -> ExpressReviewBanner limpo
                    page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const req = indexedDB.open('guara_local_db');
                          req.onerror = () => reject(req.error);
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction('app_settings', 'readwrite');
                            const all = tx.objectStore('app_settings').getAll();
                            all.onsuccess = () => {
                              const rec = all.result.find((r) => r.key === 'active_question_session:exam-nic63');
                              const parsed = JSON.parse(rec.value);
                              parsed.countdown = {
                                durationMs: 300000,
                                remainingMs: 120000,
                                targetEndAtMs: Date.now() - 2000,
                                status: 'running',
                              };
                              tx.objectStore('app_settings').put({ ...rec, value: JSON.stringify(parsed) });
                            };
                            tx.oncomplete = () => { db.close(); resolve(true); };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                        })"""
                    )
                    page.reload(wait_until="networkidle")
                    banner = page.get_by_test_id("express-review-banner")
                    banner.wait_for()
                    banner_text = banner.inner_text()
                    assert "Tempo encerrado" in banner_text and "100%" in banner_text
                    assert "NaN" not in banner_text and "Infinity" not in banner_text
                    assert page.get_by_role("link", name="Voltar para Estudar").get_attribute("href") == "/estudar"
                    assert page.get_by_role("link", name="Voltar para Hoje").get_attribute("href") == "/hoje"
                    banner_ov = check_world_overflow(page, "nic63_express_banner")

                    nic63_db_checks = page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const req = indexedDB.open('guara_local_db');
                          req.onerror = () => reject(req.error);
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction(['session_logs', 'question_attempts'], 'readonly');
                            const lReq = tx.objectStore('session_logs').getAll();
                            const aReq = tx.objectStore('question_attempts').getAll();
                            tx.oncomplete = () => {
                              db.close();
                              resolve({
                                sessionModes: lReq.result.map((r) => r.mode),
                                sessionLogsCount: lReq.result.length,
                                attemptsCount: aReq.result.length,
                              });
                            };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                        })"""
                    )
                    assert nic63_db_checks["sessionLogsCount"] == 1, nic63_db_checks
                    assert nic63_db_checks["sessionModes"] == ["express_5min"], nic63_db_checks
                    assert nic63_db_checks["attemptsCount"] == 1, nic63_db_checks

                    results["scenarios"]["nic63_express_review_and_final_sprint_happy"] = {
                        "status": "PASS",
                        "sprintContrastLight": t18_sprint_light["ratio"],
                        "sprintContrastDark": t18_sprint_dark["ratio"],
                        "singleCountdownVerified": True,
                        "pauseFrozeTimer": True,
                        "exitDialogVerified": True,
                        "bannerReloadVerified": True,
                        "dbChecks": nic63_db_checks,
                        "overflowPx": {
                            "t18Auto": t18_sprint_ov,
                            "t23Express": t23_express_ov,
                            "t24Express": t24_express_ov,
                            "banner": banner_ov,
                        },
                    }
                    ctx_nic63.close()

                    # 27. NIC-63 matriz de erros (fila vazia G-04 sem timer, app_settings corrompido, sem data/passada sem NaN, countdown corrompido em reload)
                    ctx_nic63_err = browser.new_context(viewport={"width": 1280, "height": 800})
                    page = ctx_nic63_err.new_page()
                    attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                    enter_local_mode(page, base_url)

                    page.evaluate(
                        """({ pastDate }) => new Promise((resolve, reject) => {
                          const nowIso = new Date().toISOString();
                          const req = indexedDB.open('guara_local_db');
                          req.onerror = () => reject(req.error);
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction(['exam_profiles', 'app_settings'], 'readwrite');
                            tx.objectStore('exam_profiles').put({
                              id: 'exam-nic63-err', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, name: 'Concurso Erros Express', category: 'Geral',
                              questionFormat: 'a-e', targetExam: 'Analista', level: 'superior',
                              aiGuidelines: '', radarArea: 'Geral', radarKeywords: [],
                              examDate: pastDate, status: 'active',
                            });
                            tx.objectStore('app_settings').put({
                              id: 'set-active-nic63-err', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, key: 'active_exam_profile', value: 'exam-nic63-err',
                            });
                            tx.objectStore('app_settings').put({
                              id: 'set-corrupt-fs', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, key: 'final_sprint_manual:exam-nic63-err', value: '{corrompido!',
                            });
                            tx.oncomplete = () => { db.close(); resolve(true); };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                        })""",
                        {"pastDate": date_minus_2},
                    )

                    # Prova passada + preferencia corrompida + fila vazia na Revisão Expressa
                    page.goto(f"{base_url}/estudar/questoes", wait_until="networkidle")
                    assert page.locator('[data-testid="final-sprint-badge"]').count() == 0
                    assert "NaN" not in page.inner_text("main")
                    page.get_by_role("button", name="Revisão Expressa (5 min)").click()
                    page.get_by_test_id("questions-filter-empty").wait_for()
                    assert page.get_by_role("link", name="Importar PDF de prova").get_attribute("href") == "/edital/provas/importar-pdf"
                    assert page.locator('[data-testid="zen-timer"]').count() == 0

                    # Prova sem data + preferencia corrompida em /hoje e /estudar/questoes
                    page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const req = indexedDB.open('guara_local_db');
                          req.onerror = () => reject(req.error);
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction('exam_profiles', 'readwrite');
                            const g = tx.objectStore('exam_profiles').get('exam-nic63-err');
                            g.onsuccess = () => {
                              tx.objectStore('exam_profiles').put({ ...g.result, examDate: null });
                            };
                            tx.oncomplete = () => { db.close(); resolve(true); };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                        })"""
                    )
                    page.goto(f"{base_url}/estudar/questoes", wait_until="networkidle")
                    assert page.locator('[data-testid="final-sprint-badge"]').count() == 0
                    assert page.get_by_role("switch", name="Ativar Reta Final manualmente").get_attribute("aria-checked") == "false"
                    assert "NaN" not in page.inner_text("main")

                    # Countdown corrompido em active_question_session -> recuperação limpa sem tela branca
                    page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const nowIso = new Date().toISOString();
                          const req = indexedDB.open('guara_local_db');
                          req.onerror = () => reject(req.error);
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction('app_settings', 'readwrite');
                            tx.objectStore('app_settings').put({
                              id: 'set-corrupt-express', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, key: 'active_question_session:exam-nic63-err',
                              value: JSON.stringify({
                                sessionId: 'corrupt-1', accountId: 'local', examProfileId: 'exam-nic63-err',
                                mode: 'express_5min', questionIds: ['q-missing'], currentIndex: 0,
                                answersByQuestionId: {}, startedAt: nowIso, updatedAt: nowIso,
                                countdown: { durationMs: -5, remainingMs: 'bad', targetEndAtMs: null, status: 'weird' },
                              }),
                            });
                            tx.oncomplete = () => { db.close(); resolve(true); };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                        })"""
                    )
                    page.goto(f"{base_url}/estudar/questoes/sessao", wait_until="networkidle")
                    page.get_by_role("heading", name="Nenhuma sessão ativa").wait_for()
                    assert page.get_by_role("link", name="Escolher questões").get_attribute("href") == "/estudar/questoes"
                    err_ov_nic63 = check_world_overflow(page, "nic63_error_matrix")
                    assert_strict_world_copy(page, "nic63_error_matrix")

                    results["scenarios"]["nic63_error_matrix"] = {
                        "status": "PASS",
                        "emptyQueueNoTimer": True,
                        "corruptManualFallbackFalse": True,
                        "pastAndUndatedNoNan": True,
                        "corruptCountdownRecoveredCleanly": True,
                        "overflowPx": err_ov_nic63,
                    }
                    ctx_nic63_err.close()

                    # 28. NIC-64 fluxo feliz (Simulado Zen T-25..T-27: Cebraspe Prova real + Padrão Treino + boletim + histórico)
                    def check_nic64_overflow(target_page: Page, label: str) -> dict[str, int]:
                        ov_map = check_world_overflow(target_page, label)
                        target_page.set_viewport_size({"width": 480, "height": 800})
                        target_page.wait_for_timeout(80)
                        ov_480 = max(
                            0,
                            target_page.evaluate("document.documentElement.scrollWidth") - 480,
                        )
                        assert ov_480 == 0, f"Overflow {ov_480}px em {label} (480px)"
                        target_page.set_viewport_size({"width": 1280, "height": 800})
                        target_page.wait_for_timeout(60)
                        ov_map["480"] = ov_480
                        return ov_map

                    ctx_nic64 = browser.new_context(viewport={"width": 1280, "height": 800})
                    page = ctx_nic64.new_page()
                    attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                    enter_local_mode(page, base_url)

                    nic64_db_info = page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const nowIso = new Date().toISOString();
                          const req = indexedDB.open('guara_local_db');
                          req.onerror = () => reject(req.error);
                          req.onsuccess = () => {
                            const db = req.result;
                            const ver = db.version;
                            const hasMockRuns = db.objectStoreNames.contains('mock_exam_runs');
                            const tx = db.transaction([
                              'exam_profiles', 'app_settings', 'subjects',
                              'exam_packages', 'questions'
                            ], 'readwrite');
                            tx.objectStore('exam_profiles').put({
                              id: 'exam-nic64', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, name: 'PF Agente Simulado', category: 'Policial',
                              questionFormat: 'cebraspe', targetExam: 'Agente', level: 'superior',
                              aiGuidelines: '', radarArea: 'Policial', radarKeywords: [],
                              cutoffScore: 50, scoringMode: 'cebraspe', status: 'active',
                            });
                            tx.objectStore('app_settings').put({
                              id: 'set-active-nic64', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, key: 'active_exam_profile', value: 'exam-nic64',
                            });
                            tx.objectStore('subjects').put({
                              id: 'subj-nic64-adm', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, canonicalKey: 'dir-adm-nic64',
                              name: 'Direito Administrativo', weight: 'high',
                            });
                            tx.objectStore('subjects').put({
                              id: 'subj-nic64-con', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, canonicalKey: 'dir-con-nic64',
                              name: 'Direito Constitucional', weight: 'medium',
                            });
                            tx.objectStore('exam_packages').put({
                              id: 'pkg-nic64-ceb', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, title: 'PF 2025 C/E', board: 'CEBRASPE', year: 2025,
                              agency: 'PF', role: 'Agente', level: 'superior', format: 'cebraspe_tf',
                              source: 'pdf_import', enabled: true, isRemovable: true, questionCount: 3,
                            });
                            tx.objectStore('exam_packages').put({
                              id: 'pkg-nic64-mc', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, title: 'TRF 2025 ME', board: 'FGV', year: 2025,
                              agency: 'TRF', role: 'Analista', level: 'superior', format: 'multiple_choice_4',
                              source: 'pdf_import', enabled: true, isRemovable: true, questionCount: 2,
                            });
                            tx.objectStore('exam_packages').put({
                              id: 'pkg-nic64-off', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, title: 'Pacote Off', board: 'CEBRASPE', year: 2021,
                              agency: 'PF', role: 'Agente', level: 'superior', format: 'cebraspe_tf',
                              source: 'pdf_import', enabled: false, isRemovable: true, questionCount: 1,
                            });
                            const cebQs = [
                              {
                                id: 'q-n64-c1', num: 1, subj: 'subj-nic64-adm',
                                stmt: 'A autotutela permite à Administração anular seus atos ilegais.',
                                ans: 'C_TF', status: 'valid',
                              },
                              {
                                id: 'q-n64-c2', num: 2, subj: 'subj-nic64-con',
                                stmt: 'O direito à vida admite pena de morte em tempos de paz.',
                                ans: 'E_TF', status: 'valid',
                              },
                              {
                                id: 'q-n64-c3', num: 3, subj: 'subj-nic64-adm',
                                stmt: 'Item anulado pela banca examinadora após recurso.',
                                ans: 'C_TF', status: 'annulled',
                              },
                            ];
                            cebQs.forEach((q, idx) => {
                              tx.objectStore('questions').put({
                                id: q.id, accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                                deletedAt: null, revision: 1, examPackageId: 'pkg-nic64-ceb',
                                questionNumber: q.num, statement: q.stmt,
                                alternatives: [
                                  { letter: 'C_TF', text: 'Certo' },
                                  { letter: 'E_TF', text: 'Errado' },
                                ],
                                officialAnswer: q.ans, answerStatus: q.status, board: 'CEBRASPE', year: 2025,
                                agency: 'PF', role: 'Agente', subjectId: q.subj, assetIds: [],
                                contentHash: String(idx + 1).padStart(64, '7'), origin: 'real_exam',
                              });
                            });
                            tx.objectStore('questions').put({
                              id: 'q-n64-off', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, examPackageId: 'pkg-nic64-off',
                              questionNumber: 9, statement: 'Questão desativada.',
                              alternatives: [{ letter: 'C_TF', text: 'Certo' }, { letter: 'E_TF', text: 'Errado' }],
                              officialAnswer: 'C_TF', answerStatus: 'valid', board: 'CEBRASPE', year: 2021,
                              agency: 'PF', role: 'Agente', subjectId: 'subj-nic64-adm', assetIds: [],
                              contentHash: '9'.padStart(64, '7'), origin: 'real_exam',
                            });
                            tx.objectStore('questions').put({
                              id: 'q-n64-synth', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, examPackageId: 'pkg-nic64-ceb',
                              questionNumber: 10, statement: 'Item não real ignorado.',
                              alternatives: [{ letter: 'C_TF', text: 'Certo' }, { letter: 'E_TF', text: 'Errado' }],
                              officialAnswer: 'C_TF', answerStatus: 'valid', board: 'CEBRASPE', year: 2025,
                              agency: 'PF', role: 'Agente', subjectId: 'subj-nic64-adm', assetIds: [],
                              contentHash: '8'.padStart(64, '7'), origin: 'learning_fixation',
                            });
                            [1, 2].forEach((n) => {
                              tx.objectStore('questions').put({
                                id: `q-n64-m${n}`, accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                                deletedAt: null, revision: 1, examPackageId: 'pkg-nic64-mc',
                                questionNumber: n,
                                statement: `Questão múltipla escolha ${n} sobre atos administrativos.`,
                                alternatives: [
                                  { letter: 'A', text: 'Alternativa correta.' },
                                  { letter: 'B', text: 'Alternativa incorreta.' },
                                  { letter: 'C', text: 'Outra incorreta.' },
                                  { letter: 'D', text: 'Quarta alternativa.' },
                                ],
                                officialAnswer: 'A', answerStatus: 'valid', board: 'FGV', year: 2025,
                                agency: 'TRF', role: 'Analista', subjectId: 'subj-nic64-adm', assetIds: [],
                                contentHash: String(n + 20).padStart(64, '6'), origin: 'real_exam',
                              });
                            });
                            tx.oncomplete = () => {
                              db.close();
                              resolve({ version: ver, hasMockRuns });
                            };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                        })"""
                    )
                    assert nic64_db_info == {"version": 140, "hasMockRuns": True}, nic64_db_info

                    # Flow A: Cebraspe + Prova real em T-25 -> T-26 -> T-27
                    page.goto(f"{base_url}/estudar/simulado", wait_until="networkidle")
                    page.get_by_text("3 questões reais disponíveis neste formato.").wait_for()
                    assert page.locator(".guara-tactile-primary").count() == 1
                    t25_light_h1 = measure_contrast(page, "h1")
                    assert (t25_light_h1["ratio"] or 0) >= 4.5, t25_light_h1
                    page.evaluate("() => { document.documentElement.dataset.theme = 'dark'; }")
                    page.wait_for_timeout(120)
                    t25_dark_h1 = measure_contrast(page, "h1")
                    assert (t25_dark_h1["ratio"] or 0) >= 4.5, t25_dark_h1
                    page.evaluate("() => { delete document.documentElement.dataset.theme; }")
                    t25_ov = check_nic64_overflow(page, "nic64_t25")
                    assert_strict_world_copy(page, "nic64_t25")

                    page.get_by_label("Quantidade personalizada").fill("3")
                    page.get_by_role("button", name="Iniciar simulado").click()
                    page.wait_for_url("**/estudar/simulado/prova**")

                    page.get_by_text("A autotutela permite à Administração anular seus atos ilegais.").wait_for()
                    assert page.locator("aside.guara-sidebar").count() == 0
                    assert page.locator('[data-testid="zen-timer"]').count() == 1
                    assert page.get_by_test_id("zen-timer").get_attribute("data-timer-mode") == "countdown"
                    assert page.get_by_test_id("zen-timer").get_attribute("aria-live") == "off"
                    assert page.get_by_role("button", name=re.compile(r"Pausar", re.IGNORECASE)).count() == 0
                    assert page.locator("[data-answer]").count() == 0
                    assert page.locator(".guara-tactile-primary").count() == 1
                    t26_ov = check_nic64_overflow(page, "nic64_t26_real")
                    assert_strict_world_copy(page, "nic64_t26_real")

                    # Responder Q1 (Errado = errada), marcar dúvida e usar Mapa para ir à Q2
                    page.get_by_role("button", name=re.compile(r"Errado", re.IGNORECASE)).click()
                    page.get_by_role("button", name="Marcar como dúvida").click()
                    page.get_by_test_id("zen-map-toggle").click()
                    map_nav = page.get_by_role("navigation", name="Navegação entre questões da prova")
                    map_nav.wait_for()
                    assert "dúvida" in (map_nav.get_by_role("button", name=re.compile(r"^Questão 1")).get_attribute("aria-label") or "")
                    map_nav.get_by_role("button", name=re.compile(r"^Questão 2")).click()

                    page.get_by_text("O direito à vida admite pena de morte em tempos de paz.").wait_for()
                    page.get_by_role("button", name="Deixar em branco").click()
                    page.get_by_role("button", name="Próxima").click()

                    page.get_by_text("Item anulado pela banca examinadora após recurso.").wait_for()
                    page.get_by_role("button", name=re.compile(r"Certo", re.IGNORECASE)).click()

                    # Entregar prova
                    page.get_by_role("button", name="Entregar prova").click()
                    finish_dlg = page.get_by_role("dialog", name="Entregar simulado?")
                    finish_dlg.wait_for()
                    finish_dlg.get_by_role("button", name="Confirmar entrega").click()
                    page.wait_for_url("**/estudar/simulado/boletim**")

                    page.get_by_test_id("mock-report-summary").wait_for()
                    report_text = page.inner_text("main")
                    assert "Anuladas não penalizam a nota líquida." in report_text
                    assert "NaN" not in report_text and "Infinity" not in report_text
                    page.get_by_role("button", name="Enviar erradas ao Caderno de Erros").click()
                    page.get_by_text("1 questão errada enviada ao Caderno de Erros.").wait_for()
                    t27_ov = check_nic64_overflow(page, "nic64_t27")
                    assert_strict_world_copy(page, "nic64_t27")

                    # Flow B: Múltipla escolha + Treino (pausa permitida + feedback imediato + histórico com 2 provas)
                    page.goto(f"{base_url}/estudar/simulado", wait_until="networkidle")
                    page.get_by_role("button", name=re.compile(r"^Múltipla escolha")).click()
                    page.get_by_role("button", name=re.compile(r"^Treino")).click()
                    page.get_by_label("Quantidade personalizada").fill("2")
                    page.get_by_role("button", name="Iniciar simulado").click()
                    page.wait_for_url("**/estudar/simulado/prova**")
                    page.get_by_text("Questão múltipla escolha 1 sobre atos administrativos.").wait_for()
                    pause_btn = page.get_by_role("button", name="Pausar cronômetro")
                    pause_btn.wait_for()
                    pause_btn.click()
                    t_paused_m = page.get_by_test_id("zen-timer").inner_text()
                    page.wait_for_timeout(1400)
                    assert page.get_by_test_id("zen-timer").inner_text() == t_paused_m
                    page.get_by_role("button", name="Retomar cronômetro").click()

                    page.get_by_role("button", name=re.compile(r"Alternativa correta\.", re.IGNORECASE)).click()
                    fb = page.get_by_test_id("mock-training-feedback")
                    fb.wait_for()
                    assert "Resposta correta." in fb.inner_text()
                    page.get_by_role("button", name="Entregar prova").click()
                    dlg_b = page.get_by_role("dialog", name="Entregar simulado?")
                    dlg_b.wait_for()
                    dlg_b.get_by_role("button", name="Confirmar entrega").click()
                    page.wait_for_url("**/estudar/simulado/boletim**")
                    page.get_by_test_id("mock-report-summary").wait_for()
                    history_items = page.locator("section:has(h2:has-text('Histórico comparativo')) li").count()
                    assert history_items == 2, history_items

                    results["scenarios"]["nic64_mock_exam_happy"] = {
                        "status": "PASS",
                        "dbInfo": nic64_db_info,
                        "t25ContrastLightH1": t25_light_h1["ratio"],
                        "t25ContrastDarkH1": t25_dark_h1["ratio"],
                        "singleTimerRealExamNoPauseNoDataAnswer": True,
                        "trainingPauseAndFeedbackVerified": True,
                        "historyCount": history_items,
                        "overflowPx": {
                            "t25": t25_ov,
                            "t26": t26_ov,
                            "t27": t27_ov,
                        },
                    }
                    ctx_nic64.close()

                    # 29. NIC-64 matriz de erros (§7: banco insuficiente, reload sem resetar timer, pacing, tempo esgotado 00:00, id inexistente, sem cutoffScore)
                    ctx_nic64_err = browser.new_context(viewport={"width": 1280, "height": 800})
                    page = ctx_nic64_err.new_page()
                    attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                    enter_local_mode(page, base_url)

                    page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const nowIso = new Date().toISOString();
                          const req = indexedDB.open('guara_local_db');
                          req.onerror = () => reject(req.error);
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction([
                              'exam_profiles', 'app_settings', 'exam_packages', 'questions'
                            ], 'readwrite');
                            tx.objectStore('exam_profiles').put({
                              id: 'exam-nic64-err', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, name: 'Concurso Sem Corte', category: 'Geral',
                              questionFormat: 'cebraspe', targetExam: 'Técnico', level: 'medio',
                              aiGuidelines: '', radarArea: 'Geral', radarKeywords: [],
                              cutoffScore: null, status: 'active',
                            });
                            tx.objectStore('app_settings').put({
                              id: 'set-active-nic64-err', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, key: 'active_exam_profile', value: 'exam-nic64-err',
                            });
                            tx.objectStore('exam_packages').put({
                              id: 'pkg-n64-err', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, title: 'Banco Curto', board: 'CEBRASPE', year: 2025,
                              agency: 'INSS', role: 'Técnico', level: 'medio', format: 'cebraspe_tf',
                              source: 'pdf_import', enabled: true, isRemovable: true, questionCount: 3,
                            });
                            [1, 2, 3].forEach((n) => {
                              tx.objectStore('questions').put({
                                id: `q-n64e-${n}`, accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                                deletedAt: null, revision: 1, examPackageId: 'pkg-n64-err',
                                questionNumber: n,
                                statement: `Questão curta ${n} para teste de erros.`,
                                alternatives: [
                                  { letter: 'C_TF', text: 'Certo' },
                                  { letter: 'E_TF', text: 'Errado' },
                                ],
                                officialAnswer: 'C_TF', answerStatus: 'valid', board: 'CEBRASPE', year: 2025,
                                agency: 'INSS', role: 'Técnico', assetIds: [],
                                contentHash: String(n + 50).padStart(64, '4'), origin: 'real_exam',
                              });
                            });
                            tx.oncomplete = () => { db.close(); resolve(true); };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                        })"""
                    )

                    # 7.1 Banco insuficiente em T-25 (pedir 20 com apenas 3 disponíveis)
                    page.goto(f"{base_url}/estudar/simulado", wait_until="networkidle")
                    page.get_by_text("3 questões reais disponíveis neste formato.").wait_for()
                    page.get_by_role("button", name="20", exact=True).click()
                    page.get_by_role("button", name="Iniciar simulado").click()
                    page.locator('[role="alert"]').first.wait_for()
                    assert page.locator('[role="alert"]').count() == 1
                    assert "3" in page.locator('[role="alert"]').first.inner_text()
                    assert page.get_by_role("link", name="Importar PDF de prova").get_attribute("href") == "/edital/provas/importar-pdf"
                    runs_after_blocked = page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const req = indexedDB.open('guara_local_db');
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction('mock_exam_runs', 'readonly');
                            const all = tx.objectStore('mock_exam_runs').getAll();
                            all.onsuccess = () => { db.close(); resolve(all.result.length); };
                          };
                          req.onerror = () => reject(req.error);
                        })"""
                    )
                    assert runs_after_blocked == 0, runs_after_blocked
                    page.get_by_role("button", name="Ajustar para 3").click()
                    page.get_by_label("Tempo total em minutos").fill("3")
                    page.get_by_role("button", name="Iniciar simulado").click()
                    page.wait_for_url("**/estudar/simulado/prova**")

                    # 7.2 Reload em Prova real mantém respostas e targetEndAtMs (sem resetar timer) + pacing alert
                    page.get_by_text("Questão curta 1 para teste de erros.").wait_for()
                    page.get_by_role("button", name=re.compile(r"Certo", re.IGNORECASE)).click()
                    page.wait_for_timeout(150)

                    page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const req = indexedDB.open('guara_local_db');
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction('mock_exam_runs', 'readwrite');
                            const all = tx.objectStore('mock_exam_runs').getAll();
                            all.onsuccess = () => {
                              const run = all.result[0];
                              // 3 min total, 3 questões => alvo 60s/q; avança 90s => 90s restante (< 02:00) e > 60*1.15
                              tx.objectStore('mock_exam_runs').put({
                                ...run,
                                targetEndAtMs: Date.now() + 90000,
                              });
                            };
                            tx.oncomplete = () => { db.close(); resolve(true); };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                          req.onerror = () => reject(req.error);
                        })"""
                    )
                    page.reload(wait_until="networkidle")
                    page.get_by_text("Questão curta 1 para teste de erros.").wait_for()
                    assert page.get_by_role("button", name=re.compile(r"Certo", re.IGNORECASE)).get_attribute("aria-pressed") == "true"
                    reloaded_timer = page.get_by_test_id("zen-timer").inner_text()
                    assert reloaded_timer.startswith("01:"), f"Timer resetou após reload: {reloaded_timer}"
                    assert page.locator('[data-testid="zen-timer"]').count() == 1
                    page.get_by_test_id("mock-pacing-alert").wait_for()

                    # Diálogo de saída acidental
                    page.get_by_role("button", name="Sair").click()
                    exit_mock_dlg = page.get_by_role("dialog", name="Sair da prova?")
                    exit_mock_dlg.wait_for()
                    exit_mock_dlg.get_by_role("button", name="Continuar prova").click()
                    exit_mock_dlg.wait_for(state="detached", timeout=5000)

                    # 7.3 Tempo esgotado (00:00) -> entrega automaticamente para T-27 + 7.5 sem cutoffScore (zero NaN)
                    page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const req = indexedDB.open('guara_local_db');
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction('mock_exam_runs', 'readwrite');
                            const all = tx.objectStore('mock_exam_runs').getAll();
                            all.onsuccess = () => {
                              const run = all.result[0];
                              tx.objectStore('mock_exam_runs').put({
                                ...run,
                                targetEndAtMs: Date.now() + 900,
                              });
                            };
                            tx.oncomplete = () => { db.close(); resolve(true); };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                          req.onerror = () => reject(req.error);
                        })"""
                    )
                    page.reload(wait_until="networkidle")
                    page.wait_for_url("**/estudar/simulado/boletim**", timeout=10000)
                    page.get_by_test_id("mock-report-summary").wait_for()
                    no_cutoff_text = page.inner_text("main")
                    assert "Nota de corte não definida neste concurso" in no_cutoff_text
                    assert "NaN" not in no_cutoff_text and "Infinity" not in no_cutoff_text

                    # 7.4 ID de simulado inexistente em T-27
                    page.goto(f"{base_url}/estudar/simulado/boletim?id=nao-existe", wait_until="networkidle")
                    page.get_by_test_id("mock-report-not-found").wait_for()
                    assert page.get_by_role("link", name="Voltar para Simulado").get_attribute("href") == "/estudar/simulado"
                    err_ov_nic64 = check_nic64_overflow(page, "nic64_error_matrix")
                    assert_strict_world_copy(page, "nic64_error_matrix")

                    results["scenarios"]["nic64_error_matrix"] = {
                        "status": "PASS",
                        "insufficientBankSingleAlertNoEmptyRun": True,
                        "reloadPreservedAnswersAndTimer": reloaded_timer,
                        "pacingAlertShownWithSingleTimer": True,
                        "autoSubmitAtZeroVerified": True,
                        "notFoundFallbackVerified": True,
                        "missingCutoffNeutralNoNan": True,
                        "overflowPx": err_ov_nic64,
                    }
                    ctx_nic64_err.close()

                    # 30. NIC-65 fluxo feliz: Dexie v9, T-32 cadastro manual + 5 motivos + #err-filter-reason + reforço >=3 + conversão 1 clique + T-29 fila + T-30 Zen 1 timer e 3 acertos seguidos saindo da fila 1/3/7d + inbox T-27
                    ctx_nic65 = browser.new_context(viewport={"width": 1280, "height": 800})
                    page = ctx_nic65.new_page()
                    attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                    enter_local_mode(page, base_url)

                    nic65_db_info = page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const nowIso = new Date().toISOString();
                          const req = indexedDB.open('guara_local_db');
                          req.onerror = () => reject(req.error);
                          req.onsuccess = () => {
                            const db = req.result;
                            const ver = db.version;
                            const hasErrorEntries = db.objectStoreNames.contains('error_entries');
                            const tx = db.transaction([
                              'exam_profiles', 'app_settings', 'subjects', 'topics', 'exam_packages', 'questions'
                            ], 'readwrite');
                            tx.objectStore('exam_profiles').put({
                              id: 'exam-nic65', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, name: 'TRF-3 Erros', category: 'Tribunais',
                              questionFormat: 'a-d', targetExam: 'Analista', level: 'superior',
                              aiGuidelines: '', radarArea: 'Tribunais', radarKeywords: [], status: 'active',
                            });
                            tx.objectStore('app_settings').put({
                              id: 'set-active-nic65', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, key: 'active_exam_profile', value: 'exam-nic65',
                            });
                            tx.objectStore('subjects').put({
                              id: 'subj-nic65-adm', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, canonicalKey: 'dir-adm-nic65',
                              name: 'Direito Administrativo',
                            });
                            tx.objectStore('topics').put({
                              id: 'top-nic65-atos', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, subjectId: 'subj-nic65-adm',
                              canonicalKey: 'dir-adm-nic65:atos', name: 'Atos Administrativos',
                            });
                            tx.objectStore('exam_packages').put({
                              id: 'pkg-nic65', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, title: 'TRF 2025', board: 'FGV', year: 2025,
                              agency: 'TRF-3', role: 'Analista', level: 'superior', format: 'multiple_choice_4',
                              source: 'pdf_import', enabled: true, isRemovable: true, questionCount: 1,
                            });
                            tx.objectStore('questions').put({
                              id: 'q-nic65-inbox', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, examPackageId: 'pkg-nic65', questionNumber: 1,
                              statement: 'Questão importada da caixa de simulados sobre revogação.',
                              alternatives: [{ letter: 'A', text: 'Ex nunc' }, { letter: 'B', text: 'Ex tunc' }],
                              officialAnswer: 'A', answerStatus: 'valid', board: 'FGV', year: 2025,
                              agency: 'TRF-3', role: 'Analista', subjectId: 'subj-nic65-adm',
                              topicId: 'top-nic65-atos', assetIds: [], contentHash: '1'.padStart(64, '9'),
                              origin: 'real_exam',
                            });
                            // Caixa pendente simulando handoff de T-27 para validar consumo automático idempotente
                            tx.objectStore('app_settings').put({
                              id: 'set-inbox-nic65', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, key: 'error_notebook_inbox:exam-nic65',
                              value: JSON.stringify([{ questionId: 'q-nic65-inbox', mockExamRunId: 'run-legacy-1' }]),
                            });
                            tx.oncomplete = () => { db.close(); resolve({ version: ver, hasErrorEntries }); };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                        })"""
                    )
                    assert nic65_db_info == {"version": 140, "hasErrorEntries": True}, nic65_db_info

                    page.goto(f"{base_url}/revisar/erros", wait_until="networkidle")
                    page.get_by_text("Questão importada da caixa de simulados sobre revogação.").wait_for()
                    assert page.locator(".guara-tactile-primary").count() == 1
                    assert page.evaluate("document.querySelectorAll('li article, li [data-slot=\"card\"]').length") == 0
                    t32_light_h1 = measure_contrast(page, "h1")
                    assert (t32_light_h1["ratio"] or 0) >= 4.5, t32_light_h1
                    page.evaluate("() => { document.documentElement.dataset.theme = 'dark'; }")
                    page.wait_for_timeout(100)
                    t32_dark_h1 = measure_contrast(page, "h1")
                    assert (t32_dark_h1["ratio"] or 0) >= 4.5, t32_dark_h1
                    page.evaluate("() => { delete document.documentElement.dataset.theme; }")
                    t32_ov = check_nic64_overflow(page, "nic65_t32")
                    assert_strict_world_copy(page, "nic65_t32")

                    # Validar <label> associado a #err-filter-reason e exatamente 6 opções (Todos + 5 motivos)
                    reason_meta = page.evaluate(
                        """() => {
                          const el = document.getElementById('err-filter-reason');
                          const lbl = document.querySelector('label[for="err-filter-reason"]');
                          return {
                            hasLabel: Boolean(lbl),
                            optionCount: el ? el.options.length : 0,
                          };
                        }"""
                    )
                    assert reason_meta == {"hasLabel": True, "optionCount": 6}, reason_meta

                    # Cadastrar 2 erros manuais para somar 3 no mesmo tópico (dispara banner de reforço)
                    for idx, (summary_txt, reason_lbl) in enumerate([
                        ("Confundi efeitos de anulação administrativa.", "Lacuna teórica"),
                        ("Li apressadamente o enunciado sobre competência.", "Pegadinha da banca"),
                    ]):
                        page.get_by_role("button", name="Registrar erro").click()
                        dlg = page.get_by_role("dialog", name="Registrar erro")
                        dlg.wait_for()
                        dlg.get_by_label("Resumo da questão ou erro").fill(summary_txt)
                        dlg.get_by_label(reason_lbl).click()
                        if idx == 1:
                            dlg.get_by_label("Resposta esperada (opcional)").fill("Competência é irrenunciável.")
                        dlg.get_by_role("button", name="Salvar erro").click()
                        dlg.wait_for(state="detached", timeout=5000)

                    # Banner de reforço (>= 3 erros nos últimos 14d) com link /estudar/aprender?topicId=...
                    banner = page.get_by_test_id("reinforcement-banner")
                    banner.wait_for()
                    reinforce_href = banner.get_by_role("link", name="Reforçar no Aprender").get_attribute("href")
                    assert reinforce_href and "/estudar/aprender?topicId=top-nic65-atos" in reinforce_href, reinforce_href

                    # Filtrar por #err-filter-reason e recarregar para validar persistência
                    page.locator("#err-filter-reason").select_option("exam_trap")
                    page.get_by_text("Li apressadamente o enunciado sobre competência.").wait_for()
                    assert page.get_by_text("Confundi efeitos de anulação administrativa.").count() == 0
                    page.get_by_role("button", name="Converter em flashcard").click()
                    page.get_by_text('Flashcard criado no baralho "Cartões de Erros".').wait_for()
                    page.reload(wait_until="networkidle")
                    page.get_by_text("Li apressadamente o enunciado sobre competência.").wait_for()

                    # T-29 & T-30: colocar o erro como vencido hoje e executar 3 acertos seguidos até sair da fila 1/3/7d
                    def force_error_due_today():
                        page.evaluate(
                            """() => new Promise((resolve, reject) => {
                              const today = new Date().toISOString().slice(0, 10);
                              const req = indexedDB.open('guara_local_db');
                              req.onsuccess = () => {
                                const db = req.result;
                                const tx = db.transaction('error_entries', 'readwrite');
                                const all = tx.objectStore('error_entries').getAll();
                                all.onsuccess = () => {
                                  for (const rec of all.result) {
                                    if (rec.status === 'active' && rec.promptSummary.includes('competência')) {
                                      tx.objectStore('error_entries').put({ ...rec, nextReviewDate: today });
                                    }
                                  }
                                };
                                tx.oncomplete = () => { db.close(); resolve(true); };
                                tx.onerror = () => { db.close(); reject(tx.error); };
                              };
                              req.onerror = () => reject(req.error);
                            })"""
                        )

                    force_error_due_today()

                    # Confirmar DueReviewsSummaryPort refletindo 1 erro + 1 flashcard convertido em Hoje (T-18)
                    page.goto(f"{base_url}/hoje", wait_until="networkidle")
                    page.get_by_text("2 itens vencidos para começar").wait_for()

                    # Abrir T-29 (/revisar)
                    page.goto(f"{base_url}/revisar", wait_until="networkidle")
                    page.get_by_text("1 erro no ciclo 1/3/7d").wait_for()
                    page.get_by_text("1 flashcard vencido").wait_for()
                    t29_ov = check_nic64_overflow(page, "nic65_t29")
                    assert_strict_world_copy(page, "nic65_t29")

                    # Executar 3 acertos seguidos em T-30 (Zen mode, 1 único timer) + avaliação SM-2 do flashcard convertido na 1ª rodada
                    for step_hit in (1, 2, 3):
                        if step_hit > 1:
                            force_error_due_today()
                        page.goto(f"{base_url}/revisar/sessao", wait_until="networkidle")
                        page.get_by_text("Li apressadamente o enunciado sobre competência.").wait_for()
                        assert page.locator("aside.guara-sidebar").count() == 0
                        assert page.locator('[data-testid="zen-timer"]').count() == 1
                        assert page.get_by_test_id("zen-timer").get_attribute("aria-live") == "off"
                        if step_hit == 1:
                            t30_ov = check_nic64_overflow(page, "nic65_t30")
                            assert_strict_world_copy(page, "nic65_t30")
                        page.get_by_role("button", name="Mostrar resposta").click()
                        if step_hit == 1:
                            # §7.5 Espaço dentro de campo de anotação não avança fila nem vira cartão
                            note_el = page.locator("#guided-review-note")
                            note_el.fill("revisar")
                            note_el.press("Space")
                            assert page.get_by_text("Li apressadamente o enunciado sobre competência.").is_visible()
                        page.get_by_role("button", name="Acertei").click()
                        if step_hit == 1:
                            # 2º item é o flashcard convertido do erro (reutilizando FlashcardFlipCard em T-30)
                            page.get_by_test_id("flashcard-flip-card").wait_for()
                            zen_main_text = page.inner_text("main")
                            for stale_notice in (
                                "Acerto registrado",
                                "Item concluído",
                                "Ciclo reiniciado",
                            ):
                                assert stale_notice not in zen_main_text, (
                                    f"Aviso residual visível no próximo item de T-30: {stale_notice!r}"
                                )
                            assert page.get_by_test_id("flashcard-back-face").get_attribute("aria-hidden") == "true"
                            page.keyboard.press("Space")
                            page.wait_for_function(
                                "() => document.querySelector('[data-testid=\"flashcard-back-face\"]')?.getAttribute('aria-hidden') === 'false'"
                            )
                            page.keyboard.press("3")
                        page.get_by_test_id("guided-review-summary").wait_for()

                    # Verificar no IndexedDB que o item graduou (status === 'graduated') e saiu da fila
                    grad_check = page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const req = indexedDB.open('guara_local_db');
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction('error_entries', 'readonly');
                            const all = tx.objectStore('error_entries').getAll();
                            all.onsuccess = () => {
                              const found = all.result.find(r => r.promptSummary.includes('competência'));
                              db.close();
                              resolve(found ? { status: found.status, hits: found.consecutiveHits } : null);
                            };
                          };
                          req.onerror = () => reject(req.error);
                        })"""
                    )
                    assert grad_check == {"status": "graduated", "hits": 3}, grad_check

                    results["scenarios"]["nic65_error_notebook_happy"] = {
                        "status": "PASS",
                        "dbInfo": nic65_db_info,
                        "inboxConsumed": True,
                        "reasonFilterMeta": reason_meta,
                        "reinforcementLink": reinforce_href,
                        "graduatedAfterThreeHits": grad_check,
                        "t32ContrastLightH1": t32_light_h1["ratio"],
                        "t32ContrastDarkH1": t32_dark_h1["ratio"],
                        "overflowPx": {"t29": t29_ov, "t30": t30_ov, "t32": t32_ov},
                    }
                    ctx_nic65.close()

                    # 31. NIC-65 matriz de erros (§7: vazios, role=alert único preservando texto, registro corrompido, reload em T-30, rotas/IDs inválidos, espaço em busca)
                    ctx_nic65_err = browser.new_context(viewport={"width": 1280, "height": 800})
                    page = ctx_nic65_err.new_page()
                    attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                    enter_local_mode(page, base_url)

                    # 7.1 Estados vazios calmos em T-29, T-30, T-32
                    for path_empty in ("/revisar", "/revisar/sessao", "/revisar/erros"):
                        page.goto(f"{base_url}{path_empty}", wait_until="networkidle")
                        assert page.locator('img[alt]').count() >= 1, path_empty
                        assert "NaN" not in page.inner_text("main"), path_empty
                        assert_strict_world_copy(page, f"nic65_empty_{path_empty}")

                    # 7.2 Entrada inválida no ErrorEntryDialog (role=alert único, preservando texto)
                    page.get_by_role("button", name="Registrar erro").click()
                    err_dlg = page.get_by_role("dialog", name="Registrar erro")
                    err_dlg.wait_for()
                    summary_box = err_dlg.get_by_label("Resumo da questão ou erro")
                    summary_box.fill("Texto digitado que deve permanecer intacto.")
                    err_dlg.get_by_role("button", name="Salvar erro").click()
                    assert err_dlg.locator('[role="alert"]').count() == 1
                    assert summary_box.input_value() == "Texto digitado que deve permanecer intacto."
                    summary_box.fill("x" * 301)
                    err_dlg.get_by_role("button", name="Salvar erro").click()
                    assert err_dlg.locator('[role="alert"]').count() == 1
                    assert len(summary_box.input_value()) == 301
                    err_dlg.get_by_role("button", name="Cancelar").click()

                    # 7.3 Registro corrompido + 2 erros vencidos para testar reload mid-session em T-30
                    page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const nowIso = new Date().toISOString();
                          const today = nowIso.slice(0, 10);
                          const req = indexedDB.open('guara_local_db');
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction(['subjects', 'topics', 'error_entries'], 'readwrite');
                            tx.objectStore('subjects').put({
                              id: 's-err', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, canonicalKey: 's-err', name: 'Português',
                            });
                            tx.objectStore('topics').put({
                              id: 't-err', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, subjectId: 's-err', canonicalKey: 's-err:t', name: 'Crase',
                            });
                            tx.objectStore('error_entries').put({
                              id: 'corrupt-e2e', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, subjectId: 's-err', topicId: 't-err',
                              promptSummary: 'a', reason: 'motivo_ruim', status: 'active',
                              cadenceStep: 9, consecutiveHits: -2, nextReviewDate: 'invalida',
                              idempotencyKey: 'corrupt:e2e',
                            });
                            ['Item pendente A', 'Item pendente B'].forEach((label, idx) => {
                              tx.objectStore('error_entries').put({
                                id: `err-e2e-${idx + 1}`, accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                                deletedAt: null, revision: 1, subjectId: 's-err', topicId: 't-err',
                                promptSummary: label, reason: 'interpretation', status: 'active',
                                cadenceStep: 0, consecutiveHits: 0, nextReviewDate: today,
                                idempotencyKey: `e2e-due:${idx + 1}`,
                              });
                            });
                            tx.oncomplete = () => { db.close(); resolve(true); };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                          req.onerror = () => reject(req.error);
                        })"""
                    )
                    page.goto(f"{base_url}/revisar/erros", wait_until="networkidle")
                    page.get_by_test_id("error-notebook-corrupted-notice").wait_for()
                    page.get_by_text("Item pendente A").wait_for()
                    # Espaço no campo de busca não quebra nem navega
                    page.locator("#err-filter-search").fill("Item")
                    page.locator("#err-filter-search").press("Space")
                    assert page.url.endswith("/revisar/erros")

                    # 7.4 Reload no meio de T-30 preserva confirmação do item A e retoma somente item B
                    page.goto(f"{base_url}/revisar/sessao", wait_until="networkidle")
                    page.get_by_text("Item pendente A").wait_for()
                    page.get_by_role("button", name="Mostrar resposta").click()
                    page.get_by_role("button", name="Acertei").click()
                    page.get_by_text("Item pendente B").wait_for()
                    page.reload(wait_until="networkidle")
                    page.get_by_text("Item pendente B").wait_for()
                    assert page.get_by_text("Item pendente A").count() == 0
                    assert "NaN" not in page.inner_text("main")

                    # 7.5 Rotas e IDs inválidos com CTA "Voltar para Revisar"
                    page.goto(f"{base_url}/revisar/inexistente", wait_until="networkidle")
                    page.get_by_test_id("review-not-found").wait_for()
                    assert page.get_by_role("link", name="Voltar para Revisar").get_attribute("href") == "/revisar"
                    page.goto(f"{base_url}/revisar/erros?id=nao-existe", wait_until="networkidle")
                    page.get_by_test_id("error-notebook-not-found").wait_for()
                    assert page.get_by_role("link", name="Voltar para Revisar").get_attribute("href") == "/revisar"
                    err_ov_nic65 = check_nic64_overflow(page, "nic65_error_matrix")
                    assert_strict_world_copy(page, "nic65_error_matrix")

                    results["scenarios"]["nic65_error_matrix"] = {
                        "status": "PASS",
                        "emptyStatesVerified": True,
                        "invalidDialogSingleAlertPreservedText": True,
                        "corruptedRecordGracefulFallback": True,
                        "reloadMidSessionPreservedConfirmed": True,
                        "invalidRouteAndIdFallbacksVerified": True,
                        "spaceIgnoredInSearchAndNote": True,
                        "overflowPx": err_ov_nic65,
                    }
                    ctx_nic65_err.close()

                    # 32. NIC-66 fluxo feliz: Dexie v10, T-31 CRUD de baralho + 2 cartões + edição + reload + flip 3D GPU-only (Espaço + 80ms reduced-motion) + 1–4 SM-2 + sm2_daily_limit em T-29/T-18
                    ctx_nic66 = browser.new_context(viewport={"width": 1280, "height": 800})
                    page = ctx_nic66.new_page()
                    attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                    enter_local_mode(page, base_url)

                    nic66_db_info = page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const req = indexedDB.open('guara_local_db');
                          req.onerror = () => reject(req.error);
                          req.onsuccess = () => {
                            const db = req.result;
                            const out = {
                              version: db.version,
                              hasDecks: db.objectStoreNames.contains('flashcard_decks'),
                              hasCards: db.objectStoreNames.contains('flashcards'),
                            };
                            db.close();
                            resolve(out);
                          };
                        })"""
                    )
                    assert nic66_db_info == {
                        "version": 140,
                        "hasDecks": True,
                        "hasCards": True,
                    }, nic66_db_info

                    page.goto(f"{base_url}/revisar/flashcards", wait_until="networkidle")
                    page.get_by_role("heading", name="Baralhos de Flashcards").wait_for()
                    assert page.locator(".guara-tactile-primary").count() == 1
                    t31_light_h1 = measure_contrast(page, "h1")
                    assert (t31_light_h1["ratio"] or 0) >= 4.5, t31_light_h1
                    page.evaluate("() => { document.documentElement.dataset.theme = 'dark'; }")
                    page.wait_for_timeout(100)
                    t31_dark_h1 = measure_contrast(page, "h1")
                    assert (t31_dark_h1["ratio"] or 0) >= 4.5, t31_dark_h1
                    page.evaluate("() => { delete document.documentElement.dataset.theme; }")
                    t31_empty_ov = check_nic64_overflow(page, "nic66_t31_empty")
                    assert_strict_world_copy(page, "nic66_t31_empty")

                    # Criar baralho e 2 cartões
                    page.get_by_role("button", name="Criar baralho").first.click()
                    deck_dlg = page.get_by_role("dialog", name="Criar baralho")
                    deck_dlg.wait_for()
                    deck_dlg.get_by_label("Nome do baralho").fill("Direito Administrativo")
                    deck_dlg.get_by_label("Descrição (opcional)").fill("Atos e poderes")
                    deck_dlg.get_by_role("button", name="Salvar baralho").click()
                    deck_dlg.wait_for(state="detached", timeout=5000)

                    page.get_by_role("button", name="Abrir baralho").click()
                    page.get_by_text("Nenhum cartão neste baralho").wait_for()

                    for front_txt, back_txt in (
                        ("O que é autoexecutoriedade?", "Execução direta sem ordem judicial prévia."),
                        ("Qual efeito tem a revogação?", "Efeitos prospectivos (ex nunc) por mérito."),
                    ):
                        page.get_by_role("button", name="Adicionar cartão").first.click()
                        card_dlg = page.get_by_role("dialog", name="Adicionar cartão")
                        card_dlg.wait_for()
                        card_dlg.get_by_label("Frente").fill(front_txt)
                        card_dlg.get_by_label("Verso").fill(back_txt)
                        card_dlg.get_by_role("button", name="Salvar cartão").click()
                        card_dlg.wait_for(state="detached", timeout=5000)

                    # Editar 1 cartão e recarregar para validar persistência
                    page.get_by_role("button", name="Editar", exact=True).first.click()
                    edit_card_dlg = page.get_by_role("dialog", name="Editar cartão")
                    edit_card_dlg.wait_for()
                    edit_card_dlg.get_by_label("Frente").fill("O que é autoexecutoriedade dos atos?")
                    edit_card_dlg.get_by_role("button", name="Salvar alterações").click()
                    edit_card_dlg.wait_for(state="detached", timeout=5000)

                    page.reload(wait_until="networkidle")
                    page.get_by_text("O que é autoexecutoriedade dos atos?").wait_for()
                    page.get_by_text("Qual efeito tem a revogação?").wait_for()
                    t31_deck_ov = check_nic64_overflow(page, "nic66_t31_deck")
                    t31_header_bounds: dict[str, list[dict[str, float | str]]] = {}
                    for vp_width in (480, 360, 320):
                        page.set_viewport_size({"width": vp_width, "height": 800})
                        page.wait_for_timeout(80)
                        deck_header = page.locator("main header").first
                        vp_measured: list[dict[str, float | str]] = []
                        for btn_label in (
                            "Revisar agora",
                            "Adicionar cartão",
                            "Editar baralho",
                            "Excluir baralho",
                        ):
                            btn = deck_header.get_by_role("button", name=btn_label)
                            box = btn.bounding_box()
                            assert box is not None, (
                                f"[nic66_t31_deck] Botão {btn_label!r} sem boundingBox em {vp_width}px"
                            )
                            assert box["x"] >= 0 and box["x"] + box["width"] <= vp_width, (
                                f"[nic66_t31_deck] Botão {btn_label!r} recortado em {vp_width}px: {box}"
                            )
                            vp_measured.append(
                                {
                                    "label": btn_label,
                                    "x": round(box["x"], 2),
                                    "y": round(box["y"], 2),
                                    "width": round(box["width"], 2),
                                    "right": round(box["x"] + box["width"], 2),
                                }
                            )
                        t31_header_bounds[str(vp_width)] = vp_measured
                    page.set_viewport_size({"width": 1280, "height": 800})
                    page.wait_for_timeout(60)
                    assert_strict_world_copy(page, "nic66_t31_deck")

                    # Iniciar revisão em T-31 e validar flip 3D GPU-only + 80ms reduced-motion
                    page.get_by_role("button", name="Revisar agora").click()
                    flip_card = page.get_by_test_id("flashcard-flip-card")
                    flip_card.wait_for()
                    flip_style = page.evaluate(
                        """() => {
                          const card = document.querySelector('[data-testid="flashcard-flip-card"]');
                          const face = document.querySelector('[data-testid="flashcard-front-face"]');
                          const cs = getComputedStyle(card);
                          const fs = getComputedStyle(face);
                          return {
                            transformStyle: cs.transformStyle,
                            transitionProp: cs.transitionProperty,
                            backface: fs.backfaceVisibility,
                          };
                        }"""
                    )
                    assert flip_style["transformStyle"] == "preserve-3d", flip_style
                    assert flip_style["backface"] == "hidden", flip_style
                    assert "all" not in flip_style["transitionProp"], flip_style

                    # Ativar reduced-motion e confirmar fade 80ms (0.08s)
                    page.evaluate("() => { document.documentElement.dataset.reducedMotion = 'true'; }")
                    reduced_flip_dur = page.evaluate(
                        "() => getComputedStyle(document.querySelector('[data-testid=\"flashcard-flip-card\"]')).transitionDuration"
                    )
                    assert reduced_flip_dur in ("0.08s", "80ms"), reduced_flip_dur

                    # Virar com Espaço, validar aria-pressed e aria-hidden
                    assert page.get_by_test_id("flashcard-front-face").get_attribute("aria-hidden") == "false"
                    assert page.get_by_test_id("flashcard-back-face").get_attribute("aria-hidden") == "true"
                    page.keyboard.press("Space")
                    page.wait_for_function(
                        "() => document.querySelector('[data-testid=\"flashcard-flip-card\"]')?.getAttribute('data-flipped') === 'true'"
                    )
                    assert page.get_by_role("button", name="Mostrar frente").get_attribute("aria-pressed") == "true"
                    assert page.get_by_test_id("flashcard-front-face").get_attribute("aria-hidden") == "true"
                    assert page.get_by_test_id("flashcard-back-face").get_attribute("aria-hidden") == "false"

                    # Avaliar 1º cartão com tecla 4 (Fácil -> +4d, ef > 2.5) e recarregar
                    page.keyboard.press("4")
                    page.get_by_text("Cartão 2 de 2").wait_for()
                    page.reload(wait_until="networkidle")
                    # Verificar no IndexedDB que cartão 1 já foi gravado com intervalDays=4 e ef > 2.5
                    sm2_check = page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const req = indexedDB.open('guara_local_db');
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction('flashcards', 'readonly');
                            const all = tx.objectStore('flashcards').getAll();
                            all.onsuccess = () => {
                              const rated = all.result.find(c => c.front.includes('autoexecutoriedade'));
                              db.close();
                              resolve(rated ? { interval: rated.sm2.intervalDays, ef: rated.sm2.easeFactor, rep: rated.sm2.repetitions } : null);
                            };
                          };
                          req.onerror = () => reject(req.error);
                        })"""
                    )
                    assert sm2_check == {"interval": 4, "ef": 2.6, "rep": 1}, sm2_check

                    # Avaliar 2º cartão com Bom (tecla 3) e verificar T-29 com 0 vencidos
                    page.get_by_role("button", name="Revisar agora").click()
                    page.keyboard.press("Space")
                    page.wait_for_function(
                        "() => document.querySelector('[data-testid=\"flashcard-flip-card\"]')?.getAttribute('data-flipped') === 'true'"
                    )
                    page.keyboard.press("3")
                    page.get_by_test_id("flashcards-review-summary").wait_for()

                    page.goto(f"{base_url}/revisar", wait_until="networkidle")
                    page.get_by_text("Tudo revisado hoje").wait_for()

                    # Testar limite diário sm2_daily_limit = 1 com 3 cartões novos -> T-29 exibe apenas 1 flashcard vencido
                    page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const nowIso = new Date().toISOString();
                          const today = nowIso.slice(0, 10);
                          const req = indexedDB.open('guara_local_db');
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction(['flashcard_decks', 'flashcards', 'app_settings'], 'readwrite');
                            tx.objectStore('flashcard_decks').put({
                              id: 'deck-limit-e2e', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, name: 'Limite SM-2',
                            });
                            [1, 2, 3].forEach((n) => {
                              tx.objectStore('flashcards').put({
                                id: `fc-lim-${n}`, accountId: 'local', createdAt: `2027-01-01T0${n}:00:00.000Z`,
                                updatedAt: nowIso, deletedAt: null, revision: 1, deckId: 'deck-limit-e2e',
                                front: `Novo cartão ${n}`, back: `Resposta ${n}`,
                                sm2: { repetitions: 0, intervalDays: 0, easeFactor: 2.5, nextReviewDate: today },
                                nextReviewDate: today, idempotencyKey: `lim-e2e:${n}`,
                              });
                            });
                            tx.objectStore('app_settings').put({
                              id: 'set-sm2-lim', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, key: 'sm2_daily_limit', value: '1',
                            });
                            tx.oncomplete = () => { db.close(); resolve(true); };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                          req.onerror = () => reject(req.error);
                        })"""
                    )
                    page.goto(f"{base_url}/revisar", wait_until="networkidle")
                    page.get_by_text("1 flashcard vencido").wait_for()

                    results["scenarios"]["nic66_flashcards_happy"] = {
                        "status": "PASS",
                        "dbInfo": nic66_db_info,
                        "flipStyle": flip_style,
                        "reducedMotionFlipDuration": reduced_flip_dur,
                        "sm2RatedCard": sm2_check,
                        "sm2DailyLimitRespected": True,
                        "t31ContrastLightH1": t31_light_h1["ratio"],
                        "t31ContrastDarkH1": t31_dark_h1["ratio"],
                        "overflowPx": {"empty": t31_empty_ov, "deck": t31_deck_ov},
                        "deckHeaderButtonBounds": t31_header_bounds,
                    }
                    ctx_nic66.close()

                    # 33. NIC-66 matriz de erros (§7: vazios, role=alert único preservando texto, sm2 corrompido normalizado sem NaN, exclusão cancelada, atalhos ignorados em inputs, ?deckId=nao-existe)
                    ctx_nic66_err = browser.new_context(viewport={"width": 1280, "height": 800})
                    page = ctx_nic66_err.new_page()
                    attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                    enter_local_mode(page, base_url)

                    # 7.1 Estado vazio sem baralhos
                    page.goto(f"{base_url}/revisar/flashcards", wait_until="networkidle")
                    page.get_by_test_id("flashcards-empty-state").wait_for()
                    assert page.locator('img[alt]').count() >= 1

                    # 7.2 Validação dos modais com role="alert" único preservando texto + atalhos ignorados
                    page.get_by_role("button", name="Criar baralho").first.click()
                    d_dlg = page.get_by_role("dialog", name="Criar baralho")
                    d_dlg.wait_for()
                    d_name = d_dlg.get_by_label("Nome do baralho")
                    d_name.fill(" ")
                    d_name.press("Space")
                    d_name.press("1")
                    d_dlg.get_by_role("button", name="Salvar baralho").click()
                    assert d_dlg.locator('[role="alert"]').count() == 1
                    assert d_name.input_value() == "  1"
                    assert page.url.endswith("/revisar/flashcards")
                    d_name.fill("Baralho Protegido")
                    d_dlg.get_by_role("button", name="Salvar baralho").click()
                    d_dlg.wait_for(state="detached", timeout=5000)

                    page.get_by_role("button", name="Abrir baralho").click()
                    page.get_by_test_id("flashcards-empty-deck").wait_for()
                    page.get_by_role("button", name="Adicionar cartão").first.click()
                    c_dlg = page.get_by_role("dialog", name="Adicionar cartão")
                    c_dlg.wait_for()
                    c_front = c_dlg.get_by_label("Frente")
                    c_front.fill("Frente preservada 123")
                    c_front.press("Space")
                    c_dlg.get_by_role("button", name="Salvar cartão").click()
                    assert c_dlg.locator('[role="alert"]').count() == 1
                    assert c_front.input_value() == "Frente preservada 123 "
                    c_dlg.get_by_label("Verso").fill("Verso preservado")
                    c_dlg.get_by_role("button", name="Salvar cartão").click()
                    c_dlg.wait_for(state="detached", timeout=5000)

                    # 7.3 Storage corrompido (sm2 inválido / easeFactor NaN) -> normalização defensiva sem NaN
                    page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const nowIso = new Date().toISOString();
                          const req = indexedDB.open('guara_local_db');
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction(['flashcard_decks', 'flashcards'], 'readwrite');
                            const allDecks = tx.objectStore('flashcard_decks').getAll();
                            allDecks.onsuccess = () => {
                              const targetDeck = allDecks.result[0];
                              tx.objectStore('flashcards').put({
                                id: 'fc-corrupt-e2e', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                                deletedAt: null, revision: 1, deckId: targetDeck.id,
                                front: 'Cartão recuperado', back: 'Resposta recuperada com segurança',
                                sm2: { repetitions: -5, intervalDays: NaN, easeFactor: NaN, nextReviewDate: 'invalida' },
                                nextReviewDate: 'invalida', idempotencyKey: 'corrupt-fc:e2e',
                              });
                            };
                            tx.oncomplete = () => { db.close(); resolve(true); };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                          req.onerror = () => reject(req.error);
                        })"""
                    )
                    page.reload(wait_until="networkidle")
                    page.get_by_test_id("flashcards-normalized-notice").wait_for()
                    page.get_by_text("Cartão recuperado").wait_for()
                    assert "EF 2,50" in page.inner_text("main")
                    assert "NaN" not in page.inner_text("main")

                    # 7.4 Cancelar exclusão de baralho mantém todos os cartões intactos
                    page.get_by_role("button", name="Excluir baralho").click()
                    del_dlg = page.get_by_role("dialog", name="Excluir baralho?")
                    del_dlg.wait_for()
                    del_dlg.get_by_role("button", name="Cancelar").click()
                    del_dlg.wait_for(state="detached", timeout=5000)
                    assert page.get_by_text("Frente preservada 123").is_visible()
                    assert page.get_by_text("Cartão recuperado").is_visible()

                    # 7.5 Fallback limpo para ?deckId=nao-existe
                    page.goto(f"{base_url}/revisar/flashcards?deckId=nao-existe", wait_until="networkidle")
                    page.get_by_test_id("flashcards-not-found").wait_for()
                    assert page.get_by_role("link", name="Voltar para Flashcards").get_attribute("href") == "/revisar/flashcards"
                    err_ov_nic66 = check_nic64_overflow(page, "nic66_error_matrix")
                    assert_strict_world_copy(page, "nic66_error_matrix")

                    results["scenarios"]["nic66_flashcards_error_matrix"] = {
                        "status": "PASS",
                        "emptyStatesVerified": True,
                        "invalidDialogsSingleAlertPreservedText": True,
                        "corruptedSm2NormalizedNoNan": True,
                        "cancelDeletePreservedAllCards": True,
                        "invalidDeckIdFallbackVerified": True,
                        "shortcutsIgnoredInInputs": True,
                        "overflowPx": err_ov_nic66,
                    }
                    ctx_nic66_err.close()

                    # 34. NIC-67 fluxo feliz: Dexie v11, chip silencioso G-02, Pomodoro/Livre Estudo/Trabalho/Manual, reload sem perda de segundos, >=1min / <1min, reflexo em Hoje, C-04 integrado com NIC-66 e NIC-64
                    ctx_nic67 = browser.new_context(viewport={"width": 1280, "height": 800})
                    page = ctx_nic67.new_page()
                    attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                    enter_local_mode(page, base_url)

                    nic67_db_info = page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const nowIso = new Date().toISOString();
                          const req = indexedDB.open('guara_local_db');
                          req.onerror = () => reject(req.error);
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction(['subjects', 'session_logs'], 'readwrite');
                            const idxNames = Array.from(tx.objectStore('session_logs').indexNames);
                            tx.objectStore('subjects').put({
                              id: 'subj-nic67-adm', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, canonicalKey: 'dir-adm-nic67',
                              name: 'Direito Administrativo',
                            });
                            tx.oncomplete = () => {
                              const info = {
                                version: db.version,
                                hasSubjectIdx: idxNames.includes('[accountId+subjectId]'),
                                hasStartedIdx: idxNames.includes('[accountId+startedAt]'),
                                hasModeIdx: idxNames.includes('mode'),
                              };
                              db.close();
                              resolve(info);
                            };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                        })"""
                    )
                    assert nic67_db_info == {
                        "version": 140,
                        "hasSubjectIdx": True,
                        "hasStartedIdx": True,
                        "hasModeIdx": True,
                    }, nic67_db_info

                    page.goto(f"{base_url}/hoje", wait_until="networkidle")
                    chip = page.get_by_test_id("focus-footer-chip")
                    chip.wait_for()
                    assert chip.get_attribute("data-focus-status") == "idle"
                    assert page.locator('[data-testid="focus-footer-elapsed"]').count() == 0

                    # Abrir G-02 e iniciar Pomodoro -> chip ganha destaque ativo
                    chip.click()
                    pop = page.get_by_test_id("focus-popover")
                    pop.wait_for()
                    assert pop.get_by_test_id("focus-popover-clock").get_attribute("aria-live") == "off"
                    assert pop.get_by_test_id("focus-timer-announcement").get_attribute("aria-live") == "polite"
                    assert pop.locator("circle.guara-focus-ring-progress").count() == 1
                    pop.get_by_role("button", name="Iniciar").click()
                    page.wait_for_function(
                        "() => document.querySelector('[data-testid=\"focus-footer-chip\"]')?.getAttribute('data-focus-status') === 'running'"
                    )
                    page.get_by_test_id("focus-footer-elapsed").wait_for()

                    # Pausar, simular 125s acumulados no storage e recarregar -> zero perda de segundos
                    pop.get_by_role("button", name="Pausar").click()
                    page.wait_for_function(
                        "() => document.querySelector('[data-testid=\"focus-footer-chip\"]')?.getAttribute('data-focus-status') === 'paused'"
                    )
                    page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const req = indexedDB.open('guara_local_db');
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction('app_settings', 'readwrite');
                            const all = tx.objectStore('app_settings').getAll();
                            all.onsuccess = () => {
                              const item = all.result.find(r => r.key === 'focus_timer_active');
                              const parsed = JSON.parse(item.value);
                              tx.objectStore('app_settings').put({
                                ...item,
                                value: JSON.stringify({ ...parsed, accumulatedMs: 125000, startedAtMs: null, status: 'paused' }),
                              });
                            };
                            tx.oncomplete = () => { db.close(); resolve(true); };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                          req.onerror = () => reject(req.error);
                        })"""
                    )
                    page.reload(wait_until="networkidle")
                    assert page.get_by_test_id("focus-footer-chip").get_attribute("data-focus-status") == "paused"
                    assert page.get_by_test_id("focus-footer-elapsed").inner_text() == "02:05"

                    # Encerrar sessão >= 1 min -> grava em session_logs e reflete em Hoje
                    page.get_by_test_id("focus-footer-chip").click()
                    pop = page.get_by_test_id("focus-popover")
                    pop.wait_for()
                    pop.get_by_role("button", name="Encerrar").click()
                    page.get_by_text("Foco na semana: 2 min").wait_for()

                    # Sessão < 1 min não grava em session_logs
                    pop.get_by_role("tab", name="Livre").click()
                    pop.get_by_role("button", name="Estudo").click()
                    pop.get_by_role("button", name="Iniciar").click()
                    page.wait_for_function(
                        "() => document.querySelector('[data-testid=\"focus-footer-chip\"]')?.getAttribute('data-focus-status') === 'running'"
                    )
                    pop.get_by_role("button", name="Encerrar").click()
                    page.get_by_role("status").filter(
                        has_text="Sessão menor que 1 minuto não foi registrada"
                    ).first.wait_for()
                    logs_after_short = page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const req = indexedDB.open('guara_local_db');
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction('session_logs', 'readonly');
                            const all = tx.objectStore('session_logs').getAll();
                            all.onsuccess = () => { db.close(); resolve(all.result.length); };
                          };
                          req.onerror = () => reject(req.error);
                        })"""
                    )
                    assert logs_after_short == 1, logs_after_short

                    # Livre Trabalho >= 1 min (90s simulados) + Manual Estudo 45 min
                    pop.get_by_role("button", name="Trabalho").click()
                    pop.get_by_role("button", name="Iniciar").click()
                    page.wait_for_function(
                        "() => document.querySelector('[data-testid=\"focus-footer-chip\"]')?.getAttribute('data-focus-status') === 'running'"
                    )
                    page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const req = indexedDB.open('guara_local_db');
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction('app_settings', 'readwrite');
                            const all = tx.objectStore('app_settings').getAll();
                            all.onsuccess = () => {
                              const item = all.result.find(r => r.key === 'focus_timer_active');
                              const parsed = JSON.parse(item.value);
                              tx.objectStore('app_settings').put({
                                ...item,
                                value: JSON.stringify({ ...parsed, accumulatedMs: 90000, startedAtMs: null, status: 'paused' }),
                              });
                            };
                            tx.oncomplete = () => { db.close(); resolve(true); };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                          req.onerror = () => reject(req.error);
                        })"""
                    )
                    page.reload(wait_until="networkidle")
                    page.get_by_test_id("focus-footer-chip").click()
                    pop = page.get_by_test_id("focus-popover")
                    pop.wait_for()
                    pop.get_by_role("button", name="Encerrar").click()
                    page.get_by_text("Estudo: 2 min · Trabalho: 1 min").wait_for()

                    pop.get_by_role("tab", name="Manual").click()
                    pop.get_by_label("Minutos").fill("45")
                    pop.get_by_role("button", name="Registrar tempo").click()
                    page.get_by_text("Estudo: 47 min · Trabalho: 1 min").wait_for()

                    # Validar popover mobile contido no viewport em 480/360/320 px
                    mobile_pop_bounds: dict[str, dict[str, float]] = {}
                    for vp_w in (480, 360, 320):
                        page.set_viewport_size({"width": vp_w, "height": 800})
                        page.wait_for_timeout(80)
                        m_pop = page.get_by_test_id("focus-popover")
                        m_box = m_pop.bounding_box()
                        assert m_box is not None, f"Popover sem boundingBox em {vp_w}px"
                        assert m_box["x"] >= 0 and m_box["x"] + m_box["width"] <= vp_w, (
                            f"Popover recortado em {vp_w}px: {m_box}"
                        )
                        mobile_pop_bounds[str(vp_w)] = {
                            "x": round(m_box["x"], 2),
                            "right": round(m_box["x"] + m_box["width"], 2),
                        }
                    page.set_viewport_size({"width": 1280, "height": 800})
                    pop.get_by_role("button", name="Fechar foco").click()

                    # C-04 (/config/estudo): alterar Pomodoro, SM-2 e Simulado, recarregar e checar consumo em NIC-64/NIC-66
                    page.goto(f"{base_url}/config/estudo", wait_until="networkidle")
                    page.get_by_role("heading", name="Estudo e foco").wait_for()
                    c04_light_h1 = measure_contrast(page, "h1")
                    assert (c04_light_h1["ratio"] or 0) >= 4.5, c04_light_h1
                    page.evaluate("() => { document.documentElement.dataset.theme = 'dark'; }")
                    page.wait_for_timeout(100)
                    c04_dark_h1 = measure_contrast(page, "h1")
                    assert (c04_dark_h1["ratio"] or 0) >= 4.5, c04_dark_h1
                    page.evaluate("() => { delete document.documentElement.dataset.theme; }")
                    c04_ov = check_nic64_overflow(page, "nic67_c04")
                    for vp_w in (480, 360, 320):
                        page.set_viewport_size({"width": vp_w, "height": 800})
                        page.wait_for_timeout(80)
                        save_box = page.get_by_role("button", name="Salvar preferências").bounding_box()
                        assert save_box is not None and save_box["x"] >= 0 and save_box["x"] + save_box["width"] <= vp_w, (
                            f"Botão Salvar preferências recortado em {vp_w}px: {save_box}"
                        )
                    page.set_viewport_size({"width": 1280, "height": 800})
                    assert_strict_world_copy(page, "nic67_c04")

                    page.locator("#c04-pomo-focus").fill("40")
                    page.locator("#c04-sm2-limit").fill("35")
                    page.locator("#c04-mock-format").select_option("standard")
                    page.locator("#c04-mock-mode").select_option("training")
                    page.get_by_role("button", name="Salvar preferências").click()
                    page.get_by_text("Preferências de estudo e foco salvas neste dispositivo.").wait_for()
                    page.reload(wait_until="networkidle")
                    assert page.locator("#c04-pomo-focus").input_value() == "40"
                    assert page.locator("#c04-sm2-limit").input_value() == "35"
                    assert page.locator("#c04-mock-format").input_value() == "standard"
                    assert page.locator("#c04-mock-mode").input_value() == "training"

                    sm2_synced = page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const req = indexedDB.open('guara_local_db');
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction('app_settings', 'readonly');
                            const all = tx.objectStore('app_settings').getAll();
                            all.onsuccess = () => {
                              const s = all.result.find(r => r.key === 'sm2_daily_limit');
                              db.close();
                              resolve(s ? s.value : null);
                            };
                          };
                          req.onerror = () => reject(req.error);
                        })"""
                    )
                    assert sm2_synced == "35", sm2_synced

                    # Verificar consumo em T-25 (NIC-64)
                    page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const nowIso = new Date().toISOString();
                          const req = indexedDB.open('guara_local_db');
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction(['exam_profiles', 'app_settings'], 'readwrite');
                            tx.objectStore('exam_profiles').put({
                              id: 'exam-nic67', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, name: 'Concurso Foco', category: 'Geral',
                              questionFormat: 'a-e', targetExam: 'Analista', level: 'superior',
                              aiGuidelines: '', radarArea: 'Geral', radarKeywords: [], status: 'active',
                            });
                            tx.objectStore('app_settings').put({
                              id: 'set-active-nic67', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, key: 'active_exam_profile', value: 'exam-nic67',
                            });
                            tx.oncomplete = () => { db.close(); resolve(true); };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                          req.onerror = () => reject(req.error);
                        })"""
                    )
                    page.goto(f"{base_url}/estudar/simulado", wait_until="networkidle")
                    assert page.get_by_role("button", name=re.compile(r"^Múltipla escolha")).get_attribute("aria-pressed") == "true"
                    assert page.get_by_role("button", name=re.compile(r"^Treino")).get_attribute("aria-pressed") == "true"

                    results["scenarios"]["nic67_focus_timer_happy"] = {
                        "status": "PASS",
                        "dbInfo": nic67_db_info,
                        "shortSessionDiscarded": True,
                        "weeklyFocusReflectedInToday": "Estudo: 47 min · Trabalho: 1 min",
                        "mobilePopoverBounds": mobile_pop_bounds,
                        "c04ContrastLightH1": c04_light_h1["ratio"],
                        "c04ContrastDarkH1": c04_dark_h1["ratio"],
                        "sm2SyncedValue": sm2_synced,
                        "mockDefaultsConsumed": True,
                        "overflowPx": c04_ov,
                    }
                    ctx_nic67.close()

                    # 35. NIC-67 matriz de erros (§7: entradas inválidas C-04/G-02 Manual, reload em running, storage corrompido, AudioContext bloqueado, conflito Zen AC-87 e rota inválida)
                    ctx_nic67_err = browser.new_context(viewport={"width": 1280, "height": 800})
                    page = ctx_nic67_err.new_page()
                    attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                    enter_local_mode(page, base_url)

                    # 7.1 Entradas inválidas em C-04 (role="alert" único preservando valor)
                    page.goto(f"{base_url}/config/estudo", wait_until="networkidle")
                    page.locator("#c04-sm2-limit").wait_for()
                    for field_sel, bad_val in (
                        ("#c04-pomo-focus", "5"),
                        ("#c04-sm2-limit", "0"),
                        ("#c04-sm2-limit", "500"),
                    ):
                        page.locator(field_sel).fill(bad_val)
                        page.get_by_role("button", name="Salvar preferências").click()
                        assert page.locator('[role="alert"]').count() == 1
                        assert page.locator(field_sel).input_value() == bad_val

                    # 7.1b Entradas inválidas no lançamento manual de G-02
                    page.get_by_test_id("focus-footer-chip").click()
                    pop_e = page.get_by_test_id("focus-popover")
                    pop_e.wait_for()
                    pop_e.get_by_role("tab", name="Manual").click()
                    for bad_min in ("0", "-10", "999"):
                        pop_e.get_by_label("Minutos").fill(bad_min)
                        pop_e.get_by_role("button", name="Registrar tempo").click()
                        assert pop_e.locator('[role="alert"]').count() == 1
                        assert pop_e.get_by_label("Minutos").input_value() == bad_min
                    pop_e.get_by_role("button", name="Fechar foco").click()

                    # 7.3 Storage corrompido (focus_timer_active e study_focus_prefs) -> fallback seguro
                    page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const nowIso = new Date().toISOString();
                          const req = indexedDB.open('guara_local_db');
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction('app_settings', 'readwrite');
                            tx.objectStore('app_settings').put({
                              id: 'bad-ft-prefs', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, key: 'study_focus_prefs', value: '{corrompido!',
                            });
                            tx.objectStore('app_settings').put({
                              id: 'bad-ft-active', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, key: 'focus_timer_active', value: '{"startedAtMs":"abc"}',
                            });
                            tx.oncomplete = () => { db.close(); resolve(true); };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                          req.onerror = () => reject(req.error);
                        })"""
                    )
                    page.reload(wait_until="networkidle")
                    assert page.locator("#c04-pomo-focus").input_value() == "25"
                    assert page.get_by_test_id("focus-footer-chip").get_attribute("data-focus-status") == "idle"
                    assert "NaN" not in page.inner_text("main")

                    # 7.2 Reload com timer em execução (185s atrás) -> recupera sem resetar para 00:00
                    page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const now = Date.now();
                          const nowIso = new Date(now).toISOString();
                          const req = indexedDB.open('guara_local_db');
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction('app_settings', 'readwrite');
                            const all = tx.objectStore('app_settings').getAll();
                            all.onsuccess = () => {
                              const prev = all.result.find(r => r.key === 'focus_timer_active');
                              tx.objectStore('app_settings').put({
                                id: prev ? prev.id : 'run-ft-active',
                                accountId: 'local',
                                createdAt: prev ? prev.createdAt : nowIso,
                                updatedAt: nowIso,
                                deletedAt: null,
                                revision: prev ? prev.revision + 1 : 1,
                                key: 'focus_timer_active',
                                value: JSON.stringify({
                                  mode: 'free_study',
                                  status: 'running',
                                  completedCycles: 0,
                                  startedAtMs: now - 185000,
                                  accumulatedMs: 0,
                                  idempotencyKey: 'reload-run-1',
                                }),
                              });
                            };
                            tx.oncomplete = () => { db.close(); resolve(true); };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                          req.onerror = () => reject(req.error);
                        })"""
                    )
                    page.reload(wait_until="networkidle")
                    assert page.get_by_test_id("focus-footer-chip").get_attribute("data-focus-status") == "running"
                    elapsed_after_reload = page.get_by_test_id("focus-footer-elapsed").inner_text()
                    assert elapsed_after_reload.startswith("03:"), f"Tempo resetou no reload: {elapsed_after_reload}"

                    # 7.4 AudioContext bloqueado ao concluir fase Pomodoro -> avança sem exceção
                    page.add_init_script(
                        "() => { window.AudioContext = function() { throw new Error('blocked'); }; window.webkitAudioContext = window.AudioContext; }"
                    )
                    page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const now = Date.now();
                          const nowIso = new Date(now).toISOString();
                          const req = indexedDB.open('guara_local_db');
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction('app_settings', 'readwrite');
                            const all = tx.objectStore('app_settings').getAll();
                            all.onsuccess = () => {
                              const prev = all.result.find(r => r.key === 'focus_timer_active');
                              tx.objectStore('app_settings').put({
                                ...prev,
                                updatedAt: nowIso,
                                revision: prev.revision + 1,
                                value: JSON.stringify({
                                  mode: 'pomodoro',
                                  phase: 'focus',
                                  status: 'running',
                                  completedCycles: 0,
                                  startedAtMs: now - (26 * 60 * 1000),
                                  accumulatedMs: 0,
                                  idempotencyKey: 'audio-blocked-pomo-1',
                                }),
                              });
                            };
                            tx.oncomplete = () => { db.close(); resolve(true); };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                          req.onerror = () => reject(req.error);
                        })"""
                    )
                    page.reload(wait_until="networkidle")
                    page.get_by_test_id("focus-footer-chip").click()
                    page.get_by_test_id("focus-popover").wait_for()
                    page.get_by_test_id("focus-popover").get_by_text("Pausa curta", exact=True).wait_for(timeout=5000)

                    # 7.5 Conflito de cronômetro no Modo Foco Zen (AC-87) + rota inválida /config/estudo/inexistente
                    page.goto(f"{base_url}/estudar/questoes/sessao", wait_until="networkidle")
                    assert page.locator('[data-testid="focus-popover"]').count() == 0
                    assert page.locator('[data-testid="focus-footer-chip"]').count() == 0
                    assert page.locator('[data-testid="zen-timer"]').count() <= 1

                    page.goto(f"{base_url}/config/estudo/inexistente", wait_until="networkidle")
                    page.get_by_role("heading", name="Categoria não encontrada").wait_for()
                    err_ov_nic67 = check_nic64_overflow(page, "nic67_error_matrix")
                    assert_strict_world_copy(page, "nic67_error_matrix")

                    results["scenarios"]["nic67_focus_timer_error_matrix"] = {
                        "status": "PASS",
                        "invalidC04AndManualSingleAlertPreserved": True,
                        "corruptedStorageRecoveredToDefaults": True,
                        "reloadRunningTimerPreserved": elapsed_after_reload,
                        "audioBlockedPhaseAdvancedCleanly": True,
                        "zenSingleTimerNoDuplicate": True,
                        "invalidSubrouteFallbackVerified": True,
                        "overflowPx": err_ov_nic67,
                    }
                    ctx_nic67_err.close()

                    # 36. NIC-68 fluxo feliz (T-18, G-01, revisão, G-06, T-19 /hoje/desempenho, Dexie v12, idempotência e Q18)
                    ctx_nic68 = browser.new_context(viewport={"width": 1280, "height": 800})
                    page = ctx_nic68.new_page()
                    attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                    enter_local_mode(page, base_url)
                    seed_single_exam(page, "exam-nic68", "TRF-3 Analista")

                    nic68_db_info = page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const nowIso = new Date().toISOString();
                          const today = nowIso.slice(0, 10);
                          const req = indexedDB.open('guara_local_db');
                          req.onerror = () => reject(req.error);
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction(['xp_events', 'flashcard_decks', 'flashcards'], 'readwrite');
                            const idxNames = Array.from(tx.objectStore('xp_events').indexNames);
                            tx.objectStore('flashcard_decks').put({
                              id: 'deck-nic68', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, name: 'Administrativo',
                            });
                            tx.objectStore('flashcards').put({
                              id: 'fc-nic68', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, deckId: 'deck-nic68',
                              front: 'O que é autotutela?',
                              back: 'Poder de rever seus próprios atos.',
                              sm2: { repetitions: 0, intervalDays: 0, easeFactor: 2.5, nextReviewDate: today },
                              nextReviewDate: today,
                              idempotencyKey: 'fc-nic68-key',
                            });
                            tx.oncomplete = () => {
                              const info = {
                                version: db.version,
                                hasCompoundKey: idxNames.includes('[accountId+idempotencyKey]'),
                                hasSourceIdx: idxNames.includes('[accountId+source]'),
                                hasCivilDateIdx: idxNames.includes('[accountId+civilDate]'),
                                hasCreatedAtIdx: idxNames.includes('createdAt'),
                                hasGlobalIdem: idxNames.includes('idempotencyKey'),
                              };
                              db.close();
                              resolve(info);
                            };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                        })"""
                    )
                    assert nic68_db_info == {
                        "version": 140,
                        "hasCompoundKey": True,
                        "hasSourceIdx": True,
                        "hasCivilDateIdx": True,
                        "hasCreatedAtIdx": True,
                        "hasGlobalIdem": False,
                    }, nic68_db_info

                    # Zero XP inicial em Hoje (T-18)
                    page.goto(f"{base_url}/hoje", wait_until="networkidle")
                    strip = page.get_by_test_id("gamification-summary-strip")
                    strip.wait_for()
                    strip_zero_text = strip.inner_text()
                    assert "Nível 1" in strip_zero_text and "0 XP" in strip_zero_text, strip_zero_text
                    assert "0 dias seguidos" in strip_zero_text, strip_zero_text
                    assert "NaN" not in strip_zero_text and "Infinity" not in strip_zero_text

                    # Registrar estudo via G-01 (30 22 adm cebraspe -> 15 + 44 = 59 XP)
                    page.keyboard.press("Control+k")
                    ql = page.get_by_role("dialog", name="Ação rápida")
                    ql.wait_for()
                    ql.locator("input").first.fill("30 22 adm cebraspe")
                    ql.locator("input").first.press("Enter")
                    page.get_by_text("Sessão registrada: 22/30 em adm (cebraspe) · +59 XP").wait_for()
                    page.keyboard.press("Escape")
                    strip.get_by_text("59 XP").wait_for()
                    page.reload(wait_until="networkidle")
                    page.get_by_test_id("gamification-summary-strip").get_by_text("59 XP").wait_for()

                    # Concluir revisão de flashcard (+5 XP -> 64 XP) sem duplicar no reload
                    page.goto(f"{base_url}/revisar/flashcards?deckId=deck-nic68", wait_until="networkidle")
                    page.get_by_role("button", name="Revisar agora").click()
                    page.get_by_test_id("flashcard-flip-card").wait_for()
                    page.keyboard.press("Space")
                    page.wait_for_function(
                        "() => document.querySelector('[data-testid=\"flashcard-flip-card\"]')?.getAttribute('data-flipped') === 'true'"
                    )
                    page.get_by_role("button", name=re.compile(r"\bBom\b")).click()
                    page.get_by_test_id("flashcards-review-summary").wait_for()

                    # Navegar para T-19 (/hoje/desempenho) e validar progresso, 28d, resgate único (64 + 40 = 104 XP -> Nível 2) e Q18
                    page.goto(f"{base_url}/hoje/desempenho", wait_until="networkidle")
                    page.get_by_role("heading", name="Desempenho").wait_for()
                    page.get_by_text("64 XP").first.wait_for()
                    assert page.get_by_test_id("gamification-grid-28d").locator("[data-streak-status]").count() == 28
                    t19_body_lower = page.inner_text("main").lower()
                    for banned_q18 in ("ranking", "leaderboard", "loja virtual", "moedas", "corações", "vidas"):
                        assert banned_q18 not in t19_body_lower, f"Termo Q18 proibido encontrado: {banned_q18}"
                    assert_strict_world_copy(page, "nic68_t19")

                    t19_light_h1 = measure_contrast(page, "h1")
                    assert (t19_light_h1["ratio"] or 0) >= 4.5, t19_light_h1
                    page.evaluate("() => { document.documentElement.dataset.theme = 'dark'; }")
                    page.wait_for_timeout(100)
                    t19_dark_h1 = measure_contrast(page, "h1")
                    assert (t19_dark_h1["ratio"] or 0) >= 4.5, t19_dark_h1
                    page.evaluate("() => { delete document.documentElement.dataset.theme; }")

                    mission_row = page.get_by_test_id("mission-row-daily_questions")
                    mission_row.get_by_role("button", name="Resgatar bônus").click()
                    mission_row.get_by_text("Bônus creditado").wait_for()
                    page.get_by_text("Nível 2").first.wait_for()
                    page.get_by_text("104 XP").first.wait_for()

                    page.reload(wait_until="networkidle")
                    page.get_by_text("Nível 2").first.wait_for()
                    page.get_by_text("104 XP").first.wait_for()
                    page.get_by_test_id("mission-row-daily_questions").get_by_text("Bônus creditado").wait_for()

                    # Salvar preferências de metas/escudos e validar reload
                    page.locator("#gm-weekly-shields").fill("3")
                    page.locator("#gm-daily-questions").fill("25")
                    page.locator("#gm-weekly-hours").fill("12")
                    page.get_by_role("button", name="Salvar metas").click()
                    page.get_by_text("Metas e escudos salvos neste dispositivo.").wait_for()
                    page.reload(wait_until="networkidle")
                    assert page.locator("#gm-weekly-shields").input_value() == "3"
                    assert page.locator("#gm-daily-questions").input_value() == "25"
                    assert page.locator("#gm-weekly-hours").input_value() == "12"

                    # Responsividade 1280/480/360/320 px com controles contidos no viewport
                    t19_ov = check_nic64_overflow(page, "nic68_t19")
                    for vp_w in (1280, 480, 360, 320):
                        page.set_viewport_size({"width": vp_w, "height": 800})
                        page.wait_for_timeout(80)
                        save_box = page.get_by_role("button", name="Salvar metas").bounding_box()
                        assert save_box is not None and save_box["x"] >= 0 and save_box["x"] + save_box["width"] <= vp_w, (
                            f"Botão Salvar metas recortado em {vp_w}px: {save_box}"
                        )
                    page.set_viewport_size({"width": 1280, "height": 800})

                    results["scenarios"]["nic68_gamification_happy"] = {
                        "status": "PASS",
                        "dbInfo": nic68_db_info,
                        "quickLogXp": 59,
                        "afterReviewXp": 64,
                        "afterMissionBonusXp": 104,
                        "levelAfterBonus": 2,
                        "noForbiddenQ18Terms": True,
                        "t19ContrastLightH1": t19_light_h1["ratio"],
                        "t19ContrastDarkH1": t19_dark_h1["ratio"],
                        "overflowPx": t19_ov,
                    }
                    ctx_nic68.close()

                    # 37. NIC-68 matriz de erros (§7: zero XP sem NaN, prefs inválidas com role="alert" único, storage corrompido, duplo clique em missão)
                    ctx_nic68_err = browser.new_context(viewport={"width": 1280, "height": 800})
                    page = ctx_nic68_err.new_page()
                    attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                    enter_local_mode(page, base_url)
                    seed_single_exam(page, "exam-nic68-err", "TRF-3 Analista")

                    # 7.1 Zero XP / zero dias em T-18 e T-19
                    page.goto(f"{base_url}/hoje/desempenho", wait_until="networkidle")
                    page.get_by_role("heading", name="Desempenho").wait_for()
                    zero_main = page.inner_text("main")
                    assert "Nível 1" in zero_main and "0 XP" in zero_main and "0 dias" in zero_main, zero_main
                    assert "NaN" not in zero_main and "Infinity" not in zero_main

                    # 7.2 Preferências inválidas com role="alert" único preservando valores
                    for sel, bad_val in (
                        ("#gm-weekly-shields", "-1"),
                        ("#gm-weekly-shields", "99"),
                        ("#gm-daily-questions", "0"),
                        ("#gm-weekly-hours", "0"),
                    ):
                        page.locator("#gm-weekly-shields").fill("2")
                        page.locator("#gm-daily-questions").fill("20")
                        page.locator("#gm-weekly-hours").fill("10")
                        page.locator(sel).fill(bad_val)
                        page.get_by_role("button", name="Salvar metas").click()
                        assert page.locator('[role="alert"]').count() == 1
                        assert page.locator(sel).input_value() == bad_val

                    # 7.3 Storage corrompido em xp_events e gamification_prefs recuperado com segurança
                    page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const nowIso = new Date().toISOString();
                          const req = indexedDB.open('guara_local_db');
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction(['app_settings', 'xp_events', 'session_logs'], 'readwrite');
                            tx.objectStore('app_settings').put({
                              id: 'bad-gm-prefs-e2e', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, key: 'gamification_prefs', value: '{corrompido!',
                            });
                            tx.objectStore('xp_events').put({
                              id: 'bad-xp-neg-e2e', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, source: 'quick_log', amount: -50,
                              civilDate: nowIso.slice(0, 10), idempotencyKey: 'bad-neg-e2e',
                            });
                            tx.objectStore('xp_events').put({
                              id: 'bad-xp-str-e2e', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, source: 'quick_log', amount: 'abc',
                              civilDate: '2027-99-99', idempotencyKey: 'bad-str-e2e',
                            });
                            tx.objectStore('session_logs').put({
                              id: 'sess-dbl-e2e', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, startedAt: nowIso,
                              idempotencyKey: 'quick-log:sess-dbl-e2e',
                              totalQuestions: 20, correctQuestions: 15, subjectQuery: 'adm',
                            });
                            tx.oncomplete = () => { db.close(); resolve(true); };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                          req.onerror = () => reject(req.error);
                        })"""
                    )
                    page.reload(wait_until="networkidle")
                    page.get_by_test_id("gamification-corrupted-notice").wait_for()
                    assert page.locator("#gm-weekly-shields").input_value() == "2"
                    assert "NaN" not in page.inner_text("main")

                    # 7.4 Duplo clique rápido em Resgatar bônus + reload -> creditado apenas 1 vez (40 XP)
                    m_btn = page.get_by_test_id("mission-row-daily_questions").get_by_role("button", name="Resgatar bônus")
                    m_btn.evaluate("(el) => { el.click(); el.click(); }")
                    page.get_by_test_id("mission-row-daily_questions").get_by_text("Bônus creditado").wait_for()
                    page.reload(wait_until="networkidle")
                    page.get_by_text("40 XP").first.wait_for()
                    page.goto(f"{base_url}/hoje", wait_until="networkidle")
                    page.get_by_test_id("gamification-summary-strip").get_by_text("40 XP").wait_for()
                    err_ov_nic68 = check_nic64_overflow(page, "nic68_error_matrix")
                    assert_strict_world_copy(page, "nic68_error_matrix")

                    results["scenarios"]["nic68_gamification_error_matrix"] = {
                        "status": "PASS",
                        "zeroXpCleanWithoutNaN": True,
                        "invalidPrefsSingleAlertPreserved": True,
                        "corruptedStorageRecoveredSafely": True,
                        "doubleClickMissionBonusUnique": 40,
                        "overflowPx": err_ov_nic68,
                    }
                    ctx_nic68_err.close()

                    # 38. NIC-69 fluxo feliz (T-18 1 único Hero --surface-ink, ocultar/reordenar/reload/restaurar, teclado/aria-live, G-06, T-19 dados reais e T-27)
                    ctx_nic69 = browser.new_context(viewport={"width": 1280, "height": 800})
                    page = ctx_nic69.new_page()
                    page.add_init_script(
                        """(() => {
                          window.__guaraCls = 0;
                          try {
                            new PerformanceObserver((list) => {
                              for (const entry of list.getEntries()) {
                                if (!entry.hadRecentInput) window.__guaraCls += entry.value;
                              }
                            }).observe({ type: 'layout-shift', buffered: true });
                          } catch {}
                        })();"""
                    )
                    attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                    enter_local_mode(page, base_url)
                    seed_single_exam(page, "exam-nic69", "TRF-3 Analista")

                    page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const now = new Date();
                          const nowIso = now.toISOString();
                          const today = nowIso.slice(0, 10);
                          const examDateObj = new Date(now.getTime() + 10 * 86400000);
                          const examDate = examDateObj.toISOString().slice(0, 10);
                          const req = indexedDB.open('guara_local_db');
                          req.onerror = () => reject(req.error);
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction(
                              ['exam_profiles', 'subjects', 'question_attempts', 'session_logs', 'mock_exam_runs', 'xp_events'],
                              'readwrite',
                            );
                            const examReq = tx.objectStore('exam_profiles').get('exam-nic69');
                            examReq.onsuccess = () => {
                              if (examReq.result) {
                                tx.objectStore('exam_profiles').put({
                                  ...examReq.result,
                                  examDate,
                                  cutoffScore: 60,
                                });
                              }
                            };
                            tx.objectStore('subjects').put({
                              id: 'subj-nic69-adm', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, canonicalKey: 'direito-adm-nic69',
                              weight: 'high', name: 'Direito Administrativo',
                            });
                            tx.objectStore('question_attempts').put({
                              id: 'att-nic69-1', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, sessionId: 'sess-nic69', examProfileId: 'exam-nic69',
                              questionId: 'q-nic69-1', subjectId: 'subj-nic69-adm', isCorrect: true,
                              struckOptions: [], elapsedMs: 9000, idempotencyKey: 'att-nic69-1',
                            });
                            tx.objectStore('question_attempts').put({
                              id: 'att-nic69-2-annulled', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, sessionId: 'sess-nic69', examProfileId: 'exam-nic69',
                              questionId: 'q-nic69-2', subjectId: 'subj-nic69-adm', isCorrect: null,
                              struckOptions: [], elapsedMs: 7000, idempotencyKey: 'att-nic69-2',
                            });
                            tx.objectStore('session_logs').put({
                              id: 'log-nic69-study', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, startedAt: nowIso,
                              idempotencyKey: 'log-nic69-study', totalQuestions: 0, correctQuestions: 0,
                              subjectQuery: 'Estudo livre', mode: 'free_study', focusCategory: 'study',
                              durationSeconds: 5400, durationMinutes: 90,
                            });
                            tx.objectStore('session_logs').put({
                              id: 'log-nic69-work', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, startedAt: nowIso,
                              idempotencyKey: 'log-nic69-work', totalQuestions: 0, correctQuestions: 0,
                              subjectQuery: 'Trabalho livre', mode: 'free_work', focusCategory: 'work',
                              durationSeconds: 1800, durationMinutes: 30,
                            });
                            tx.objectStore('mock_exam_runs').put({
                              id: 'mock-nic69-1', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, examProfileId: 'exam-nic69',
                              format: 'cebraspe', mode: 'real_exam', status: 'completed',
                              questionIds: ['q-nic69-1'], answers: {}, durationMs: 600000,
                              startedAt: nowIso, targetEndAtMs: 0, finishedAt: nowIso,
                              score: {
                                totalQuestions: 20, answeredCount: 20, correctCount: 16, wrongCount: 4,
                                blankCount: 0, annulledCount: 0, netScore: 12, netPercent: 64,
                                cutoffDiff: 4, avgSecondsPerQuestion: 30,
                              },
                              idempotencyKey: 'mock-nic69-1',
                            });
                            tx.objectStore('xp_events').put({
                              id: 'xp-nic69-1', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, source: 'question_answered', amount: 10,
                              civilDate: today, idempotencyKey: 'xp-nic69-1', points: 10,
                              reason: 'question_answered',
                            });
                            tx.oncomplete = () => { db.close(); resolve(true); };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                        })"""
                    )

                    page.goto(f"{base_url}/hoje", wait_until="networkidle")
                    page.get_by_test_id("daily-trail-section").wait_for()
                    page.get_by_test_id("home-block-subject_accuracy").wait_for()
                    t18_interactive_ms = page.evaluate("() => performance.now()")
                    t18_cls = page.evaluate("() => Number((window.__guaraCls || 0).toFixed(4))")
                    assert t18_interactive_ms < 2000, f"T-18 interativa acima de 2s: {t18_interactive_ms}"
                    assert t18_cls < 0.1, f"T-18 CLS acima de 0.1: {t18_cls}"

                    # Exatamente 1 Hero --surface-ink e 1 botão primário preenchido em T-18
                    ink_check = page.evaluate(
                        """() => {
                          const heroes = document.querySelectorAll('.guara-hero-surface').length;
                          const heroEl = document.querySelector('.guara-hero-surface');
                          const heroBg = heroEl ? getComputedStyle(heroEl).backgroundColor : '';
                          let sameInkBlocks = 0;
                          for (const sec of document.querySelectorAll('main section, main article')) {
                            if (getComputedStyle(sec).backgroundColor === heroBg && heroBg !== '') {
                              sameInkBlocks += 1;
                            }
                          }
                          const primaryBtns = document.querySelectorAll('main button.guara-tactile-primary').length;
                          return { heroes, sameInkBlocks, primaryBtns };
                        }"""
                    )
                    assert ink_check == {"heroes": 1, "sameInkBlocks": 1, "primaryBtns": 1}, ink_check

                    canonical_order = ["consistency_28d", "weekly_goals", "exam_countdown", "subject_accuracy"]
                    actual_order = page.evaluate(
                        "() => Array.from(document.querySelectorAll('[data-home-block-key]')).map(el => el.getAttribute('data-home-block-key'))"
                    )
                    assert actual_order == canonical_order, actual_order

                    # Personalizar blocos: ocultar 1, reordenar outro por teclado (foco preservado + aria-live), reload e Restaurar padrão
                    page.get_by_role("button", name="Personalizar blocos").click()
                    customizer = page.get_by_test_id("home-blocks-customizer")
                    customizer.wait_for()
                    customizer.get_by_role("switch", name="Exibir Contagem regressiva").click()
                    page.wait_for_function("() => !document.querySelector('[data-testid=\"home-block-exam_countdown\"]')")

                    move_up_btn = customizer.get_by_role("button", name="Subir Acerto por matéria")
                    move_up_btn.focus()
                    page.keyboard.press("Enter")
                    live_txt = customizer.get_by_test_id("home-blocks-live-status").inner_text()
                    assert "Acerto por matéria" in live_txt and "posição 3 de 4" in live_txt, live_txt
                    focused_label = page.evaluate("() => document.activeElement?.getAttribute('aria-label') || ''")
                    assert focused_label == "Subir Acerto por matéria", focused_label

                    page.reload(wait_until="networkidle")
                    page.get_by_test_id("home-block-subject_accuracy").wait_for()
                    assert page.locator('[data-testid="home-block-exam_countdown"]').count() == 0
                    persisted_order = page.evaluate(
                        "() => Array.from(document.querySelectorAll('[data-home-block-key]')).map(el => el.getAttribute('data-home-block-key'))"
                    )
                    assert persisted_order == ["consistency_28d", "weekly_goals", "subject_accuracy"], persisted_order

                    page.get_by_role("button", name="Personalizar blocos").click()
                    page.get_by_test_id("home-blocks-customizer").get_by_role("button", name="Restaurar padrão").click()
                    page.get_by_test_id("home-block-exam_countdown").wait_for()
                    restored_order = page.evaluate(
                        "() => Array.from(document.querySelectorAll('[data-home-block-key]')).map(el => el.getAttribute('data-home-block-key'))"
                    )
                    assert restored_order == canonical_order, restored_order

                    t18_light_h1 = measure_contrast(page, "h1")
                    assert (t18_light_h1["ratio"] or 0) >= 4.5, t18_light_h1
                    page.evaluate("() => { document.documentElement.dataset.theme = 'dark'; }")
                    page.wait_for_timeout(100)
                    t18_dark_h1 = measure_contrast(page, "h1")
                    assert (t18_dark_h1["ratio"] or 0) >= 4.5, t18_dark_h1
                    page.evaluate("() => { delete document.documentElement.dataset.theme; }")
                    t18_ov = check_nic64_overflow(page, "nic69_t18")
                    assert_strict_world_copy(page, "nic69_t18")

                    # G-06 Fechamento do dia -> GamificationSummaryStrip + guara-celebration.svg + voltar para /hoje
                    page.get_by_role("button", name="4. Fechar o dia").click()
                    g06 = page.get_by_role("dialog", name="Fechamento do dia")
                    g06.wait_for()
                    g06.get_by_test_id("gamification-summary-compact").wait_for()
                    mascot_alt = g06.get_by_role("img").get_attribute("alt") or ""
                    assert 0 < len(mascot_alt) <= 125, mascot_alt
                    assert "NaN" not in g06.inner_text()
                    g06.get_by_role("button", name="Voltar para Hoje").click()
                    g06.wait_for(state="hidden")
                    assert "/hoje" in page.url

                    # T-19 Desempenho com dados 100% reais
                    page.goto(f"{base_url}/hoje/desempenho", wait_until="networkidle")
                    page.get_by_role("heading", name="Desempenho").wait_for()
                    assert page.locator("h1").count() == 1
                    assert page.get_by_test_id("gamification-grid-28d").locator("[data-streak-status]").count() == 28
                    assert page.locator('[data-testid="gamification-grid-28d"]').count() == 1
                    acc_text = page.get_by_test_id("perf-subject-accuracy").inner_text()
                    assert "Direito Administrativo" in acc_text and "1/1" in acc_text and "100%" in acc_text, acc_text
                    hrs_text = page.get_by_test_id("perf-weekly-hours").inner_text()
                    assert "Estudo" in hrs_text and "1h 30min" in hrs_text and "Trabalho" in hrs_text and "30 min" in hrs_text, hrs_text
                    mock_text = page.get_by_test_id("perf-mock-history").inner_text()
                    assert "+4,0 acima do corte" in mock_text, mock_text

                    t19_body_lower = page.inner_text("main").lower()
                    for banned_q18 in ("ranking", "leaderboard", "loja virtual", "moedas", "corações", "vidas"):
                        assert banned_q18 not in t19_body_lower, f"Termo Q18 proibido encontrado em T-19: {banned_q18}"
                    assert_strict_world_copy(page, "nic69_t19")

                    t19_light_h1 = measure_contrast(page, "h1")
                    assert (t19_light_h1["ratio"] or 0) >= 4.5, t19_light_h1
                    page.evaluate("() => { document.documentElement.dataset.theme = 'dark'; }")
                    page.wait_for_timeout(100)
                    t19_dark_h1 = measure_contrast(page, "h1")
                    assert (t19_dark_h1["ratio"] or 0) >= 4.5, t19_dark_h1
                    page.evaluate("() => { delete document.documentElement.dataset.theme; }")
                    t19_ov = check_nic64_overflow(page, "nic69_t19")

                    # Link para T-27 (Boletim de simulados)
                    page.get_by_test_id("mock-history-row-mock-nic69-1").get_by_role("link", name="Ver boletim").click()
                    page.wait_for_url("**/estudar/simulado/boletim?id=mock-nic69-1")

                    results["scenarios"]["nic69_dashboard_happy"] = {
                        "status": "PASS",
                        "t18SingleHeroInkAndCta": ink_check,
                        "t18InteractiveMs": round(t18_interactive_ms, 1),
                        "t18Cls": t18_cls,
                        "keyboardReorderFocusPreserved": True,
                        "layoutReloadPersistedAndRestored": True,
                        "g06SummaryAndMascotAltLen": len(mascot_alt),
                        "t19RealMetricsAndT27Link": True,
                        "t18ContrastLightDark": [t18_light_h1["ratio"], t18_dark_h1["ratio"]],
                        "t19ContrastLightDark": [t19_light_h1["ratio"], t19_dark_h1["ratio"]],
                        "overflowPx": {"t18": t18_ov, "t19": t19_ov},
                    }
                    ctx_nic69.close()

                    # 39. NIC-69 matriz de erros (§7: estado vazio calmo, home_layout_prefs corrompido, ocultar todos os blocos, rota /hoje/inexistente e falha parcial de listMockHistoryUseCase)
                    ctx_nic69_err = browser.new_context(viewport={"width": 1280, "height": 800})
                    page = ctx_nic69_err.new_page()
                    attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                    enter_local_mode(page, base_url)

                    # 7.1 Conta nova / estados vazios calmos em T-18 e T-19
                    page.get_by_test_id("today-empty-state").wait_for()
                    assert "NaN" not in page.inner_text("main") and "-Infinity" not in page.inner_text("main")
                    page.goto(f"{base_url}/hoje/desempenho", wait_until="networkidle")
                    page.get_by_test_id("perf-subject-accuracy-empty").wait_for()
                    page.get_by_test_id("perf-mock-history-empty").wait_for()
                    empty_t19 = page.inner_text("main")
                    assert "0 min" in empty_t19 and "Nível 1" in empty_t19 and "0%" in empty_t19, empty_t19
                    assert "NaN" not in empty_t19 and "-Infinity" not in empty_t19

                    # 7.2 home_layout_prefs corrompido (JSON malformado e chave desconhecida)
                    seed_single_exam(page, "exam-nic69-err", "TRF-3 Analista")
                    for bad_value in ("{corrompido!", json.dumps({"blocks": [{"key": "hack", "order": 99}]})):
                        page.evaluate(
                            """(val) => new Promise((resolve, reject) => {
                              const nowIso = new Date().toISOString();
                              const req = indexedDB.open('guara_local_db');
                              req.onsuccess = () => {
                                const db = req.result;
                                const tx = db.transaction('app_settings', 'readwrite');
                                tx.objectStore('app_settings').put({
                                  id: 'bad-home-layout-e2e', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                                  deletedAt: null, revision: 1, key: 'home_layout_prefs', value: val,
                                });
                                tx.oncomplete = () => { db.close(); resolve(true); };
                                tx.onerror = () => { db.close(); reject(tx.error); };
                              };
                              req.onerror = () => reject(req.error);
                            })""",
                            bad_value,
                        )
                        page.goto(f"{base_url}/hoje", wait_until="networkidle")
                        page.get_by_test_id("home-block-consistency_28d").wait_for()
                        recovered_order = page.evaluate(
                            "() => Array.from(document.querySelectorAll('[data-home-block-key]')).map(el => el.getAttribute('data-home-block-key'))"
                        )
                        assert recovered_order == ["consistency_28d", "weekly_goals", "exam_countdown", "subject_accuracy"], recovered_order

                    # 7.4 Ocultar todos os blocos secundários em T-18
                    page.get_by_role("button", name="Personalizar blocos").click()
                    customizer_e = page.get_by_test_id("home-blocks-customizer")
                    for label in (
                        "Exibir Constância 28 dias",
                        "Exibir Metas da semana",
                        "Exibir Contagem regressiva",
                        "Exibir Acerto por matéria",
                    ):
                        customizer_e.get_by_role("switch", name=label).click()
                    page.get_by_test_id("home-blocks-all-hidden").wait_for()
                    assert page.get_by_test_id("daily-trail-section").is_visible()
                    assert page.get_by_role("button", name="Personalizar blocos").is_visible()
                    page.get_by_test_id("home-blocks-all-hidden").get_by_role("button", name="Restaurar padrão").click()
                    page.get_by_test_id("home-block-consistency_28d").wait_for()

                    # 7.5 Rota inválida /hoje/inexistente
                    page.goto(f"{base_url}/hoje/inexistente", wait_until="networkidle")
                    page.get_by_role("heading", name="Página não encontrada").wait_for()
                    page.get_by_text("Ir para Hoje", exact=True).click()
                    page.wait_for_url("**/hoje")
                    err_ov_nic69 = check_nic64_overflow(page, "nic69_error_matrix")
                    assert_strict_world_copy(page, "nic69_error_matrix")
                    ctx_nic69_err.close()

                    # 7.3 Falha parcial real em listMockHistoryUseCase (rejeição IndexedDB de mock_exam_runs)
                    ctx_nic69_partial = browser.new_context(viewport={"width": 1280, "height": 800})
                    page = ctx_nic69_partial.new_page()
                    attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                    enter_local_mode(page, base_url)
                    seed_single_exam(page, "exam-nic69-partial", "TRF-3 Analista")
                    page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const nowIso = new Date().toISOString();
                          const req = indexedDB.open('guara_local_db');
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction(['subjects', 'question_attempts', 'session_logs'], 'readwrite');
                            tx.objectStore('subjects').put({
                              id: 'subj-p1', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, canonicalKey: 'adm-p1', weight: 'high',
                              name: 'Direito Administrativo',
                            });
                            tx.objectStore('question_attempts').put({
                              id: 'att-p1', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, sessionId: 'sess-p1', examProfileId: 'exam-nic69-partial',
                              questionId: 'q-p1', subjectId: 'subj-p1', isCorrect: true,
                              struckOptions: [], elapsedMs: 5000, idempotencyKey: 'att-p1',
                            });
                            tx.objectStore('session_logs').put({
                              id: 'log-p1', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, startedAt: nowIso,
                              idempotencyKey: 'log-p1', totalQuestions: 0, correctQuestions: 0,
                              subjectQuery: 'Estudo livre', mode: 'free_study', focusCategory: 'study',
                              durationSeconds: 3600, durationMinutes: 60,
                            });
                            tx.oncomplete = () => { db.close(); resolve(true); };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                          req.onerror = () => reject(req.error);
                        })"""
                    )
                    page.add_init_script(
                        """(() => {
                          const origGetAll = IDBIndex.prototype.getAll;
                          IDBIndex.prototype.getAll = function (...args) {
                            if (this.objectStore && this.objectStore.name === 'mock_exam_runs') {
                              throw new DOMException('Simulated mock_exam_runs read failure', 'AbortError');
                            }
                            return origGetAll.apply(this, args);
                          };
                        })();"""
                    )
                    page.goto(f"{base_url}/hoje/desempenho", wait_until="networkidle")
                    page.get_by_test_id("perf-mock-history").get_by_role("alert").wait_for()
                    assert page.locator('[role="alert"]').count() == 1
                    assert "1h" in page.get_by_test_id("perf-weekly-hours").inner_text()
                    assert "1/1" in page.get_by_test_id("perf-subject-accuracy").inner_text()
                    assert page.get_by_test_id("gamification-grid-28d").locator("[data-streak-status]").count() == 28
                    assert "Nível 1" in page.inner_text("main")
                    partial_ov_nic69 = check_nic64_overflow(page, "nic69_partial_failure")
                    assert_strict_world_copy(page, "nic69_partial_failure")
                    ctx_nic69_partial.close()

                    results["scenarios"]["nic69_dashboard_error_matrix"] = {
                        "status": "PASS",
                        "emptyStatesCalmWithoutNaN": True,
                        "corruptedHomeLayoutRecovered": True,
                        "hideAllBlocksHeroAndResetAccessible": True,
                        "invalidRouteFallbackToHoje": True,
                        "partialMockHistoryFailureIsolatedSingleAlert": True,
                        "overflowPx": {"error": err_ov_nic69, "partial": partial_ov_nic69},
                    }

                    # 40. NIC-71/NIC-76 upgrade real Dexie v12 -> v14 + snapshot guara_pre_migration_v14 + backfill *Key + taxonomy_aliases
                    ctx_nic71 = browser.new_context(viewport={"width": 1280, "height": 800})
                    page = ctx_nic71.new_page()
                    attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                    seed_v12_url = f"{base_url}/__seed-v12"

                    def _serve_seed_html(route: Any) -> None:
                        route.fulfill(
                            status=200,
                            content_type="text/html; charset=utf-8",
                            body="<!doctype html><html><body>seed-v12</body></html>",
                        )

                    page.route(seed_v12_url, _serve_seed_html)
                    page.goto(seed_v12_url, wait_until="domcontentloaded")

                    # Cria banco real na versão 12 (Dexie 120) antes de qualquer script do app abrir o IndexedDB
                    page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const nowIso = new Date().toISOString();
                          const req = indexedDB.open('guara_local_db', 120);
                          req.onupgradeneeded = () => {
                            const db = req.result;
                            const s1 = db.createObjectStore('app_settings', { keyPath: 'id' });
                            s1.createIndex('accountId', 'accountId');
                            s1.createIndex('[accountId+key]', ['accountId', 'key'], { unique: true });
                            s1.createIndex('updatedAt', 'updatedAt');
                            const s2 = db.createObjectStore('exam_profiles', { keyPath: 'id' });
                            s2.createIndex('accountId', 'accountId');
                            s2.createIndex('status', 'status');
                            s2.createIndex('updatedAt', 'updatedAt');
                            s2.createIndex('[accountId+updatedAt]', ['accountId', 'updatedAt']);
                            for (const name of ['subjects','topics','exam_topic_links','session_logs','activities','ai_provider_configs','ai_task_routes','exam_packages','shared_passages','questions','question_assets','study_blocks','question_attempts','question_reports','mock_exam_runs','error_entries','flashcard_decks','flashcards','sync_outbox']) {
                              const st = db.createObjectStore(name, { keyPath: 'id' });
                              st.createIndex('accountId', 'accountId');
                            }
                            const xp = db.createObjectStore('xp_events', { keyPath: 'id' });
                            xp.createIndex('accountId', 'accountId');
                            xp.createIndex('[accountId+idempotencyKey]', ['accountId', 'idempotencyKey'], { unique: true });
                            xp.createIndex('[accountId+source]', ['accountId', 'source']);
                            xp.createIndex('[accountId+civilDate]', ['accountId', 'civilDate']);
                            xp.createIndex('[accountId+updatedAt]', ['accountId', 'updatedAt']);
                            xp.createIndex('createdAt', 'createdAt');
                            db.createObjectStore('schema_migrations', { keyPath: 'version' });
                          };
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction(['xp_events', 'questions', 'schema_migrations'], 'readwrite');
                            tx.objectStore('xp_events').put({
                              id: 'xp-v12-e2e-keep', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, source: 'quick_log', amount: 25,
                              civilDate: nowIso.slice(0, 10), idempotencyKey: 'xp-v12-e2e-keep',
                              points: 25, reason: 'quick_log',
                            });
                            tx.objectStore('questions').put({
                              id: 'q-v12-e2e-backfill', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, examPackageId: 'pkg-v12',
                              statement: 'Questão legada para backfill de taxonomia.',
                              alternatives: [], answerStatus: 'valid',
                              board: 'CESPE/UnB', year: 2025,
                              agency: 'Tribunal Regional Federal da 3ª Região',
                              role: 'Analista Judiciário', assetIds: [],
                              contentHash: 'e'.repeat(64), origin: 'real_exam',
                            });
                            for (let v = 1; v <= 12; v += 1) {
                              tx.objectStore('schema_migrations').put({
                                version: v, appliedAt: nowIso, checksum: 'seed-v12',
                              });
                            }
                            tx.oncomplete = () => { db.close(); resolve(true); };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                          req.onerror = () => reject(req.error);
                        })"""
                    )
                    page.unroute(seed_v12_url, _serve_seed_html)

                    # Reabre o app (dispara snapshot guara_pre_migration_v14 e upgrade v12 -> v14)
                    enter_local_mode(page, base_url)
                    nic71_db_info = page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const req = indexedDB.open('guara_local_db');
                          req.onerror = () => reject(req.error);
                          req.onsuccess = () => {
                            try {
                              const db = req.result;
                              const tx = db.transaction(['schema_migrations', 'xp_events', 'questions', 'learning_lesson_cache', 'learning_progress', 'taxonomy_aliases'], 'readonly');
                              const cacheStore = tx.objectStore('learning_lesson_cache');
                              const progStore = tx.objectStore('learning_progress');
                              const qStore = tx.objectStore('questions');
                              const aliasStore = tx.objectStore('taxonomy_aliases');
                              const cacheCompoundUnique = cacheStore.indexNames.contains('[accountId+cacheKey]') && cacheStore.index('[accountId+cacheKey]').unique;
                              const cacheTopicIdx = cacheStore.indexNames.contains('[accountId+topicId]');
                              const cacheKindIdx = cacheStore.indexNames.contains('[accountId+kind]');
                              const cacheCreatedIdx = cacheStore.indexNames.contains('createdAt');
                              const cacheGlobalUnique = Array.from(cacheStore.indexNames).some(n => n === 'cacheKey' && cacheStore.index(n).unique);
                              const progCompoundUnique = progStore.indexNames.contains('[accountId+topicId]') && progStore.index('[accountId+topicId]').unique;
                              const progMasteryIdx = progStore.indexNames.contains('[accountId+masteryLevel]');
                              const progUpdatedIdx = progStore.indexNames.contains('updatedAt');
                              const progGlobalUnique = Array.from(progStore.indexNames).some(n => n === 'topicId' && progStore.index(n).unique);
                              const aliasCompoundUnique = aliasStore.indexNames.contains('[accountId+dimension+aliasKey]') && aliasStore.index('[accountId+dimension+aliasKey]').unique;
                              const aliasGlobalUnique = Array.from(aliasStore.indexNames).some(n => n === 'aliasKey' && aliasStore.index(n).unique);
                              const qBoardYearIdx = qStore.indexNames.contains('[accountId+boardKey+year]');
                              const qAgencyIdx = qStore.indexNames.contains('[accountId+agencyKey]');
                              const qRoleIdx = qStore.indexNames.contains('[accountId+roleKey]');
                              const qStatusIdx = qStore.indexNames.contains('[accountId+answerStatus]');
                              const qSubjectTopicIdx = qStore.indexNames.contains('[accountId+subjectKey+topicKey]');
                              const migReq = tx.objectStore('schema_migrations').getAll();
                              const xpReq = tx.objectStore('xp_events').get('xp-v12-e2e-keep');
                              const qReq = qStore.get('q-v12-e2e-backfill');
                              tx.oncomplete = () => {
                                try {
                                  const out = {
                                    version: db.version,
                                    migrations: migReq.result.map(m => m.version).sort((a, b) => a - b),
                                    keptXpId: xpReq.result ? xpReq.result.id : null,
                                    backfillBoardKey: qReq.result ? qReq.result.boardKey : null,
                                    backfillAgencyKey: qReq.result ? qReq.result.agencyKey : null,
                                    backfillRoleKey: qReq.result ? qReq.result.roleKey : null,
                                    backfillHashKept: qReq.result ? qReq.result.contentHash === 'e'.repeat(64) : false,
                                    aliasCompoundUnique,
                                    aliasGlobalUnique,
                                    qBoardYearIdx,
                                    qAgencyIdx,
                                    qRoleIdx,
                                    qStatusIdx,
                                    qSubjectTopicIdx,
                                    cacheCompoundUnique,
                                    cacheTopicIdx,
                                    cacheKindIdx,
                                    cacheCreatedIdx,
                                    cacheGlobalUnique,
                                    progCompoundUnique,
                                    progMasteryIdx,
                                    progUpdatedIdx,
                                    progGlobalUnique,
                                  };
                                  db.close();
                                  const snapReq = indexedDB.open('guara_pre_migration_v14');
                                  snapReq.onsuccess = () => {
                                    try {
                                      const sdb = snapReq.result;
                                      const stx = sdb.transaction('snapshots', 'readonly');
                                      const sget = stx.objectStore('snapshots').get('latest');
                                      sget.onsuccess = () => {
                                        const snap = sget.result;
                                        out.snapshotFrom = snap ? snap.fromVersion : null;
                                        out.snapshotTo = snap ? snap.toVersion : null;
                                        out.snapshotXpCount = snap && snap.tables && snap.tables.xp_events ? snap.tables.xp_events.length : 0;
                                        sdb.close();
                                        resolve(out);
                                      };
                                      sget.onerror = () => { sdb.close(); reject(sget.error); };
                                    } catch (err) {
                                      reject(err);
                                    }
                                  };
                                  snapReq.onerror = () => reject(snapReq.error);
                                } catch (err) {
                                  db.close();
                                  reject(err);
                                }
                              };
                              tx.onerror = () => { db.close(); reject(tx.error); };
                            } catch (err) {
                              reject(err);
                            }
                          };
                        })"""
                    )
                    assert nic71_db_info == {
                        "version": 140,
                        "migrations": [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14],
                        "keptXpId": "xp-v12-e2e-keep",
                        "backfillBoardKey": "cebraspe",
                        "backfillAgencyKey": "trf-3",
                        "backfillRoleKey": "analista-judiciario",
                        "backfillHashKept": True,
                        "aliasCompoundUnique": True,
                        "aliasGlobalUnique": False,
                        "qBoardYearIdx": True,
                        "qAgencyIdx": True,
                        "qRoleIdx": True,
                        "qStatusIdx": True,
                        "qSubjectTopicIdx": True,
                        "cacheCompoundUnique": True,
                        "cacheTopicIdx": True,
                        "cacheKindIdx": True,
                        "cacheCreatedIdx": True,
                        "cacheGlobalUnique": False,
                        "progCompoundUnique": True,
                        "progMasteryIdx": True,
                        "progUpdatedIdx": True,
                        "progGlobalUnique": False,
                        "snapshotFrom": 12,
                        "snapshotTo": 14,
                        "snapshotXpCount": 1,
                    }, nic71_db_info

                    # Semeia concurso ativo para que /estudar exiba os links de destino (incl. Aprender)
                    seed_single_exam(page, "exam-nic71", "TRF-3 Analista")
                    page.goto(f"{base_url}/hoje", wait_until="networkidle")
                    page.get_by_role("link", name="Estudar").first.click()
                    page.wait_for_url("**/estudar")
                    page.locator('a[href="/estudar/aprender"]').first.wait_for()
                    page.locator('a[href="/estudar/aprender"]').first.click()
                    page.wait_for_url("**/estudar/aprender")
                    page.get_by_role("heading", name="Aprender", exact=True).wait_for()
                    assert page.locator("main button.guara-tactile-primary").count() == 1
                    page.get_by_test_id("learning-empty-state").wait_for()
                    page.get_by_role("button", name="Carregar lição offline").click()
                    page.get_by_test_id("learning-cached-list").wait_for()
                    page.get_by_role("link", name="Abrir lição").first.click()
                    page.wait_for_url("**/estudar/aprender/*")
                    page.get_by_test_id("learn-fixation-badge").wait_for()
                    assert "Exercício de fixação — não é questão oficial de prova" in page.inner_text("main")

                    # Desliga rede (offline: True) e navega SPA /hoje -> /estudar -> /estudar/aprender -> T-22 abrindo do cache
                    ctx_nic71.set_offline(True)
                    page.get_by_role("button", name="Sair").click()
                    page.get_by_role("dialog", name="Sair da micro-lição?").wait_for()
                    page.get_by_role("button", name="Sair para Aprender").click()
                    page.wait_for_url("**/estudar/aprender")
                    page.get_by_role("link", name="Hoje").first.click()
                    page.wait_for_url("**/hoje")
                    page.get_by_role("link", name="Estudar").first.click()
                    page.wait_for_url("**/estudar")
                    page.locator('a[href="/estudar/aprender"]').first.click()
                    page.wait_for_url("**/estudar/aprender")
                    page.get_by_test_id("learning-cached-list").wait_for()
                    assert "Disponível offline" in page.inner_text("main")
                    assert "Princípios da Administração Pública (LIMPE)" in page.inner_text("main")
                    page.get_by_role("link", name="Abrir lição").first.click()
                    page.wait_for_url("**/estudar/aprender/*")
                    page.get_by_test_id("learn-fixation-badge").wait_for()
                    assert "Princípios da Administração Pública (LIMPE)" in page.inner_text("main")
                    ctx_nic71.set_offline(False)

                    # Confirma invariante AC-72: apenas a questão real semeada para backfill v14 permanece em questions
                    q_rows_nic71 = page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const req = indexedDB.open('guara_local_db');
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction('questions', 'readonly');
                            const all = tx.objectStore('questions').getAll();
                            all.onsuccess = () => {
                              db.close();
                              resolve(all.result.map(q => ({ id: q.id, origin: q.origin })));
                            };
                            all.onerror = () => { db.close(); reject(all.error); };
                          };
                          req.onerror = () => reject(req.error);
                        })"""
                    )
                    assert q_rows_nic71 == [
                        {"id": "q-v12-e2e-backfill", "origin": "real_exam"}
                    ], q_rows_nic71

                    learn_light_h1 = measure_contrast(page, "h1")
                    assert (learn_light_h1["ratio"] or 0) >= 4.5, learn_light_h1
                    page.evaluate("() => { document.documentElement.dataset.theme = 'dark'; }")
                    learn_dark_h1 = measure_contrast(page, "h1")
                    assert (learn_dark_h1["ratio"] or 0) >= 4.5, learn_dark_h1
                    page.evaluate("() => { document.documentElement.dataset.theme = 'light'; }")
                    learn_ov = check_nic64_overflow(page, "nic71_learn_happy")
                    assert_strict_world_copy(page, "nic71_learn_happy")
                    assert_no_forbidden_copy(page, forbidden_patterns, "nic71_learn_happy")
                    ctx_nic71.close()

                    results["scenarios"]["nic71_learning_mode_offline_and_migration"] = {
                        "status": "PASS",
                        "dexieV12ToV13AndSnapshot": True,
                        "dexieV12ToV14AndSnapshot": True,
                        "offlineStarterAndCacheReopen": True,
                        "questionsTableUntouched": True,
                        "contrastLightDark": [learn_light_h1["ratio"], learn_dark_h1["ratio"]],
                        "overflowPx": learn_ov,
                    }

                    # 41. NIC-71 matriz de erros (§7: cache corrompido, origin: real_exam, XSS escapado e falha offline/HTTP 500 mantendo cache acessível)
                    class _Nic71FailHandler(http.server.BaseHTTPRequestHandler):
                        def do_POST(self) -> None:
                            body = b'{"error":{"message":"Simulated 500"}}'
                            self.send_response(500)
                            self.send_header("Content-Type", "application/json")
                            self.send_header("Access-Control-Allow-Origin", "*")
                            self.send_header("Content-Length", str(len(body)))
                            self.end_headers()
                            self.wfile.write(body)

                        def do_OPTIONS(self) -> None:
                            self.send_response(204)
                            self.send_header("Access-Control-Allow-Origin", "*")
                            self.send_header("Access-Control-Allow-Headers", "*")
                            self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
                            self.end_headers()

                        def log_message(self, format: str, *args: Any) -> None:
                            return

                    fail_server = socketserver.TCPServer(("127.0.0.1", 0), _Nic71FailHandler)
                    fail_port = fail_server.server_address[1]
                    fail_thread = threading.Thread(target=fail_server.serve_forever, daemon=True)
                    fail_thread.start()
                    fail_base = f"http://127.0.0.1:{fail_port}"

                    try:
                        ctx_nic71_err = browser.new_context(viewport={"width": 1280, "height": 800})
                        page = ctx_nic71_err.new_page()
                        attach_monitors(
                            page,
                            base_url,
                            console_errors,
                            page_errors,
                            external_requests,
                            allowed_mock_prefixes=(fail_base,),
                            ignore_expected_mock_network_errors=True,
                        )
                        enter_local_mode(page, base_url)

                        # Semeia: 1 registro corrompido, 1 com origin: real_exam, 1 válido com XSS, 1 erro em error_entries e 1 provedor IA apontando para HTTP 500
                        page.evaluate(
                            """(failUrl) => new Promise((resolve, reject) => {
                              const nowIso = new Date().toISOString();
                              const req = indexedDB.open('guara_local_db');
                              req.onsuccess = () => {
                                const db = req.result;
                                const tx = db.transaction(['learning_lesson_cache', 'error_entries', 'ai_provider_configs'], 'readwrite');
                                const cache = tx.objectStore('learning_lesson_cache');
                                cache.put({
                                  id: 'corrupt-1', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                                  deletedAt: null, revision: 1, cacheKey: 'core:corrupt-1', title: 'Quebrada',
                                });
                                cache.put({
                                  id: 'bad-real-exam-e2e', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                                  deletedAt: null, revision: 1, subjectId: 'subj-adm', topicId: 'top-limpe',
                                  kind: 'core', title: 'Contaminada real_exam', estimatedMinutes: 4,
                                  cacheKey: 'core:bad-real-exam',
                                  cards: [{ id: 'c1', title: 'T', body: 'B' }],
                                  exercises: [{
                                    id: 'e-bad', origin: 'real_exam', format: 'true_false',
                                    prompt: 'Tentativa proibida', options: ['Certo', 'Errado'],
                                    correctAnswer: 'Certo', hint: 'H', explanationDetailed: 'D', explanationConcise: 'C',
                                  }],
                                });
                                cache.put({
                                  id: 'safe-xss-e2e', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                                  deletedAt: null, revision: 1, subjectId: 'subj-adm', topicId: 'top-limpe',
                                  kind: 'core', title: 'Lição <script>window.__guaraXss=1</script>', estimatedMinutes: 4,
                                  cacheKey: 'core:safe-xss',
                                  cards: [{ id: 'cx', title: 'Card', body: '<img src=x onerror="window.__guaraXss=2">' }],
                                  exercises: [{
                                    id: 'ex-xss', origin: 'learning_fixation', format: 'true_false',
                                    prompt: 'Teste seguro <script>window.__guaraXss=3</script>', options: ['Certo', 'Errado'],
                                    correctAnswer: 'Certo', hint: 'H', explanationDetailed: 'D', explanationConcise: 'C',
                                  }],
                                });
                                tx.objectStore('error_entries').put({
                                  id: 'err-nic71-1', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                                  deletedAt: null, revision: 1, subjectId: 'subj-adm', topicId: 'top-limpe',
                                  promptSummary: 'Erro em publicidade para reforço', reason: 'theory_gap',
                                  status: 'active', cadenceStep: 0, consecutiveHits: 0,
                                  nextReviewDate: nowIso.slice(0, 10), idempotencyKey: 'err-nic71-1',
                                });
                                tx.objectStore('ai_provider_configs').put({
                                  id: 'prov-nic71-500', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                                  deletedAt: null, revision: 1, name: 'Mock 500', kind: 'openai_compatible',
                                  baseUrl: failUrl, models: ['mock-model'], enabled: true, hasSecret: false,
                                  persistSecretOptIn: false, timeoutMs: 5000,
                                });
                                tx.oncomplete = () => { db.close(); resolve(true); };
                                tx.onerror = () => { db.close(); reject(tx.error); };
                              };
                              req.onerror = () => reject(req.error);
                            })""",
                            fail_base,
                        )

                        page.goto(f"{base_url}/estudar/aprender?topicId=top-limpe", wait_until="networkidle")
                        notice = page.get_by_test_id("learning-corrupted-notice")
                        notice.wait_for()
                        assert "2 registros inválidos" in notice.inner_text(), notice.inner_text()
                        assert page.locator('[data-testid="learning-open-lesson-corrupt-1"]').count() == 0
                        assert page.locator('[data-testid="learning-open-lesson-bad-real-exam-e2e"]').count() == 0

                        # Abre payload XSS escapado no player T-22 e verifica zero execução
                        page.get_by_test_id("learning-open-lesson-safe-xss-e2e").click()
                        page.wait_for_url("**/estudar/aprender/safe-xss-e2e")
                        page.get_by_test_id("learn-fixation-badge").wait_for()
                        player_text = page.inner_text("main")
                        assert '<img src=x onerror="window.__guaraXss=2">' in player_text, player_text
                        assert page.evaluate("() => window.__guaraXss === undefined") is True
                        page.get_by_role("button", name="Sair").click()
                        page.get_by_role("dialog", name="Sair da micro-lição?").wait_for()
                        page.get_by_role("button", name="Sair para Aprender").click()
                        page.wait_for_url("**/estudar/aprender")
                        page.goto(f"{base_url}/estudar/aprender?topicId=top-limpe", wait_until="networkidle")
                        page.get_by_test_id("learning-open-lesson-safe-xss-e2e").wait_for()

                        # Falha HTTP 500 ao gerar reforço -> 1 role="alert" com CTA /config/ia mantendo cache acessível
                        page.get_by_role("button", name="Gerar reforço com meus erros").click()
                        page.locator('[role="alert"]').wait_for()
                        assert page.locator('[role="alert"]').count() == 1
                        assert page.locator('[role="alert"]').get_by_role("link", name="Configurar IA").get_attribute("href") == "/config/ia"
                        assert page.get_by_test_id("learning-open-lesson-safe-xss-e2e").is_visible()

                        # Falha offline ao gerar reforço -> 1 role="alert" mantendo cache acessível
                        ctx_nic71_err.set_offline(True)
                        page.get_by_role("button", name="Gerar reforço com meus erros").click()
                        page.wait_for_function(
                            "() => document.querySelectorAll('[role=\"alert\"]').length === 1 && document.querySelector('[role=\"alert\"]').textContent.toLowerCase().includes('sem conexão')"
                        )
                        assert page.get_by_test_id("learning-open-lesson-safe-xss-e2e").is_visible()
                        ctx_nic71_err.set_offline(False)

                        # Confirma questions permanece vazia (AC-72)
                        q_count_err = page.evaluate(
                            """() => new Promise((resolve, reject) => {
                              const req = indexedDB.open('guara_local_db');
                              req.onsuccess = () => {
                                const db = req.result;
                                const tx = db.transaction('questions', 'readonly');
                                const c = tx.objectStore('questions').count();
                                c.onsuccess = () => { db.close(); resolve(c.result); };
                                c.onerror = () => { db.close(); reject(c.error); };
                              };
                              req.onerror = () => reject(req.error);
                            })"""
                        )
                        assert q_count_err == 0, q_count_err

                        err_ov_nic71 = check_nic64_overflow(page, "nic71_learn_error_matrix")
                        assert_strict_world_copy(page, "nic71_learn_error_matrix")
                        assert_no_forbidden_copy(page, forbidden_patterns, "nic71_learn_error_matrix")
                        ctx_nic71_err.close()
                    finally:
                        fail_server.shutdown()
                        fail_server.server_close()

                    results["scenarios"]["nic71_learning_mode_error_matrix"] = {
                        "status": "PASS",
                        "corruptAndRealExamDiscarded": True,
                        "xssEscapedZeroExecution": True,
                        "aiHttp500AndOfflineSingleAlertWithCacheAccessible": True,
                        "questionsTableUntouched": True,
                        "overflowPx": err_ov_nic71,
                    }

                    def check_box_contained(target_page: Page, selector: str, label: str) -> dict[str, int]:
                        res: dict[str, int] = {}
                        for vw in (1280, 480, 360, 320):
                            target_page.set_viewport_size({"width": vw, "height": 800})
                            target_page.wait_for_timeout(80)
                            metrics = target_page.evaluate(
                                """(sel) => {
                                  const el = document.querySelector(sel);
                                  const main = document.querySelector('main');
                                  const overflow = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
                                  if (!el || !main) return { ok: false, overflow, rightDelta: 999, leftDelta: -999 };
                                  const er = el.getBoundingClientRect();
                                  const mr = main.getBoundingClientRect();
                                  return {
                                    ok: er.left >= -1 && er.right <= window.innerWidth + 1 && er.right <= mr.right + 1,
                                    overflow,
                                    leftDelta: Math.round(er.left),
                                    rightDelta: Math.round(window.innerWidth - er.right),
                                  };
                                }""",
                                selector,
                            )
                            assert metrics["overflow"] == 0, f"Overflow {metrics} em {label} ({vw}px)"
                            assert metrics["ok"], f"Elemento recortado {selector}: {metrics} em {label} ({vw}px)"
                            res[str(vw)] = metrics["overflow"]
                        target_page.set_viewport_size({"width": 1280, "height": 800})
                        target_page.wait_for_timeout(60)
                        return res

                    def assert_no_q18_terms(target_page: Page, label: str) -> None:
                        body_text = target_page.inner_text("body")
                        for term in (r"\bvidas\b", r"\bcorações\b", r"\branking\b", r"\bleaderboard\b", r"\bloja virtual\b", r"\bmoedas\b"):
                            assert not re.search(term, body_text, re.IGNORECASE), (
                                f"Termo proibido Q18 ({term}) encontrado em {label}"
                            )

                    # 42. NIC-72 fluxo feliz T-21 (?topicId, reforço >=3, selo offline) -> T-22 (Zen, 1 timer, 0 vidas, selo AC-72 sem recorte, 3 formatos mouse/teclado, troca chips, dica, re-prática, 1 clique Caderno de Erros e conclusão)
                    ctx_nic72 = browser.new_context(viewport={"width": 1280, "height": 800})
                    page = ctx_nic72.new_page()
                    attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                    enter_local_mode(page, base_url)
                    seed_single_exam(page, "exam-nic72", "TRF-3 Analista")

                    page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const nowIso = new Date().toISOString();
                          const req = indexedDB.open('guara_local_db');
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction(['subjects', 'topics', 'learning_lesson_cache', 'error_entries', 'xp_events'], 'readwrite');
                            tx.objectStore('subjects').put({
                              id: 'subj-nic72-adm', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, canonicalKey: 'adm-n72',
                              name: 'Direito Administrativo',
                            });
                            tx.objectStore('topics').put({
                              id: 'top-nic72-limpe', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, subjectId: 'subj-nic72-adm',
                              canonicalKey: 'adm-n72:limpe', name: 'Princípios LIMPE',
                            });
                            tx.objectStore('learning_lesson_cache').put({
                              id: 'lesson-nic72-full', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, subjectId: 'subj-nic72-adm', topicId: 'top-nic72-limpe',
                              kind: 'core', title: 'Princípios da Administração (LIMPE)', estimatedMinutes: 4,
                              cacheKey: 'core:subj-nic72-adm:top-nic72-limpe:v1',
                              cards: [{
                                id: 'c-n72-1', title: 'Núcleo do art. 37',
                                body: 'Legalidade, Impessoalidade, Moralidade, Publicidade e Eficiência.',
                              }],
                              exercises: [
                                {
                                  id: 'ex-n72-mcq', origin: 'learning_fixation', format: 'mcq_commented',
                                  prompt: 'Qual princípio proíbe promoção pessoal de autoridade?',
                                  options: ['Impessoalidade', 'Eficiência', 'Publicidade', 'Autotutela'],
                                  correctAnswer: 'Impessoalidade',
                                  hint: 'Pense na finalidade pública acima do nome do gestor.',
                                  explanationDetailed: 'Passo a passo: impessoalidade veda promoção pessoal.',
                                  explanationConcise: 'Impessoalidade veda promoção pessoal.',
                                },
                                {
                                  id: 'ex-n72-tf', origin: 'learning_fixation', format: 'true_false',
                                  prompt: 'A publicidade é a regra na Administração Pública.',
                                  options: ['Certo', 'Errado'],
                                  correctAnswer: 'Certo',
                                  hint: 'Sigilo apenas nas hipóteses legais.',
                                  explanationDetailed: 'Passo a passo: publicidade permite controle social.',
                                  explanationConcise: 'Publicidade é regra.',
                                },
                                {
                                  id: 'ex-n72-chips', origin: 'learning_fixation', format: 'fill_blank_chips',
                                  prompt: 'O princípio da ___ busca economicidade nos serviços.',
                                  chips: ['  eficiência  ', 'omissão', 'sigilo'],
                                  correctAnswer: 'eficiência',
                                  hint: 'Entrou no art. 37 com a EC 19/1998.',
                                  explanationDetailed: 'Passo a passo: eficiência busca qualidade e economia.',
                                  explanationConcise: 'Eficiência exige economicidade.',
                                },
                              ],
                            });
                            for (let i = 1; i <= 3; i += 1) {
                              tx.objectStore('error_entries').put({
                                id: `err-n72-${i}`, accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                                deletedAt: null, revision: 1, subjectId: 'subj-nic72-adm', topicId: 'top-nic72-limpe',
                                promptSummary: `Erro recente ${i} em LIMPE`, reason: 'theory_gap',
                                status: 'active', cadenceStep: 0, consecutiveHits: 0,
                                nextReviewDate: nowIso.slice(0, 10), idempotencyKey: `err-n72-${i}`,
                              });
                            }
                            tx.objectStore('xp_events').put({
                              id: 'xp-nic72-prev', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, source: 'quick_log', amount: 20,
                              civilDate: nowIso.slice(0, 10), idempotencyKey: 'xp-nic72-prev',
                              points: 20, reason: 'quick_log',
                            });
                            tx.oncomplete = () => { db.close(); resolve(true); };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                          req.onerror = () => reject(req.error);
                        })"""
                    )

                    page.goto(f"{base_url}/estudar/aprender?topicId=top-nic72-limpe", wait_until="networkidle")
                    page.get_by_test_id("learning-topic-filter").wait_for()
                    page.get_by_test_id("reinforcement-highlight-top-nic72-limpe").wait_for()
                    assert "direito administrativo" in page.inner_text("main").lower()
                    assert "Iniciante" in page.inner_text("main")
                    assert "Disponível offline" in page.inner_text("main")
                    assert "3 erros recentes" in page.inner_text("main")
                    assert page.locator("main button.guara-tactile-primary").count() == 1
                    t21_light_h1 = measure_contrast(page, "h1")
                    assert (t21_light_h1["ratio"] or 0) >= 4.5, t21_light_h1
                    page.evaluate("() => { document.documentElement.dataset.theme = 'dark'; }")
                    page.wait_for_timeout(120)
                    t21_dark_h1 = measure_contrast(page, "h1")
                    assert (t21_dark_h1["ratio"] or 0) >= 4.5, t21_dark_h1
                    page.evaluate("() => { document.documentElement.dataset.theme = 'light'; }")
                    t21_ov = check_box_contained(page, '[data-testid="reinforcement-highlight-top-nic72-limpe"]', "nic72_t21")
                    assert_strict_world_copy(page, "nic72_t21")
                    assert_no_forbidden_copy(page, forbidden_patterns, "nic72_t21")
                    assert_no_q18_terms(page, "nic72_t21")

                    # Abre T-22 em Modo Foco Zen
                    page.get_by_test_id("learning-open-lesson-lesson-nic72-full").click()
                    page.wait_for_url("**/estudar/aprender/lesson-nic72-full")
                    page.get_by_test_id("learn-fixation-badge").wait_for()
                    assert page.locator("aside.guara-sidebar").count() == 0
                    assert page.locator("header.guara-mobile-header").count() == 0
                    assert page.locator('[data-testid="zen-timer"]').count() == 1
                    assert page.locator('header.guara-zen-bar [role="progressbar"]').count() == 1
                    assert page.locator('[data-testid="zen-combo-counter"]').count() == 1
                    assert_no_q18_terms(page, "nic72_t22")
                    t22_badge_ov = check_box_contained(page, '[data-testid="learn-fixation-badge"]', "nic72_t22_badge")
                    t22_light_h1 = measure_contrast(page, "h1")
                    assert (t22_light_h1["ratio"] or 0) >= 4.5, t22_light_h1
                    page.evaluate("() => { document.documentElement.dataset.theme = 'dark'; }")
                    page.wait_for_timeout(120)
                    t22_dark_h1 = measure_contrast(page, "h1")
                    assert (t22_dark_h1["ratio"] or 0) >= 4.5, t22_dark_h1
                    page.evaluate("() => { document.documentElement.dataset.theme = 'light'; }")

                    page.get_by_role("button", name="Começar exercícios").click()
                    page.get_by_test_id("learn-exercise-ex-n72-mcq").wait_for()
                    # Confirmar vazio bloqueia com role="alert" único
                    page.get_by_role("button", name="Confirmar").click()
                    assert page.locator('[role="alert"]').count() == 1

                    # Dica progressiva não revela gabarito
                    page.get_by_role("button", name="Ver dica").click()
                    hint_text = page.get_by_test_id("learn-hint-panel").inner_text()
                    assert "Pense na finalidade pública acima do nome do gestor." in hint_text
                    assert "Impessoalidade" not in hint_text

                    # Remove foco do botão da dica para validar atalho global Enter no player
                    page.evaluate("() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); }")

                    # 1) MCQ por teclado ('b' -> erro + 'Enter') -> combo 0 + 1 clique Caderno de Erros
                    page.keyboard.press("b")
                    page.keyboard.press("Enter")
                    fb = page.get_by_test_id("learn-feedback-panel")
                    fb.wait_for()
                    assert "Combo: 0" in fb.inner_text()
                    fb.get_by_role("button", name="Enviar ao Caderno de Erros").click()
                    page.get_by_role("button", name="Salvo no Caderno de Erros").wait_for()
                    page.keyboard.press("Enter")

                    # 2) Certo/Errado por teclado ('c' + 'Enter') -> combo 1
                    page.get_by_test_id("learn-exercise-ex-n72-tf").wait_for()
                    page.keyboard.press("c")
                    page.keyboard.press("Enter")
                    fb2 = page.get_by_test_id("learn-feedback-panel")
                    fb2.wait_for()
                    assert "Combo: 1" in fb2.inner_text()
                    page.keyboard.press("Enter")

                    # 3) Chips: confirmar vazio bloqueia (role="alert" único); insere com Enter, troca com Espaço ignorando espaços extras
                    page.get_by_test_id("learn-exercise-ex-n72-chips").wait_for()
                    page.get_by_role("button", name="Confirmar").click()
                    assert page.locator('[role="alert"]').count() == 1
                    page.get_by_test_id("available-chip-1").focus()
                    page.keyboard.press("Enter")
                    assert page.get_by_test_id("fill-blank-slot").inner_text().strip() == "omissão"
                    page.get_by_test_id("available-chip-0").focus()
                    page.keyboard.press(" ")
                    assert page.get_by_test_id("fill-blank-slot").inner_text().strip() == "eficiência"
                    page.get_by_role("button", name="Confirmar").click()
                    fb3 = page.get_by_test_id("learn-feedback-panel")
                    fb3.wait_for()
                    assert "Combo: 2" in fb3.inner_text()
                    fb3.get_by_role("button", name="Próximo exercício").click()

                    # 4) Re-prática do item errado ('a' + 'Enter') -> combo 3 -> conclusão
                    page.get_by_test_id("learn-repractice-badge").wait_for()
                    page.keyboard.press("a")
                    page.keyboard.press("Enter")
                    fb4 = page.get_by_test_id("learn-feedback-panel")
                    fb4.wait_for()
                    assert "Combo: 3" in fb4.inner_text()
                    fb4.get_by_role("button", name="Concluir lição").click()
                    page.get_by_test_id("learn-completed-screen").wait_for()
                    page.wait_for_function("() => document.body.innerText.includes('Praticando')")
                    t22_done_ov = check_nic64_overflow(page, "nic72_t22_completed")
                    assert_strict_world_copy(page, "nic72_t22_completed")
                    assert_no_forbidden_copy(page, forbidden_patterns, "nic72_t22_completed")
                    assert_no_q18_terms(page, "nic72_t22_completed")

                    nic72_db = page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const req = indexedDB.open('guara_local_db');
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction(['questions', 'error_entries', 'xp_events', 'learning_progress'], 'readonly');
                            const qC = tx.objectStore('questions').count();
                            const eC = tx.objectStore('error_entries').count();
                            const xpA = tx.objectStore('xp_events').getAll();
                            const pA = tx.objectStore('learning_progress').getAll();
                            tx.oncomplete = () => {
                              db.close();
                              resolve({
                                questions: qC.result,
                                errorEntries: eC.result,
                                xpSources: xpA.result.map(x => x.source).sort(),
                                xpIds: xpA.result.map(x => x.id).sort(),
                                masteryLevels: pA.result.map(p => p.masteryLevel),
                              });
                            };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                          req.onerror = () => reject(req.error);
                        })"""
                    )
                    assert nic72_db["questions"] == 0, nic72_db
                    assert nic72_db["errorEntries"] == 4, nic72_db
                    assert nic72_db["xpSources"] == ["micro_lesson_completed", "quick_log"], nic72_db
                    assert len(nic72_db["xpIds"]) == 2 and "xp-nic72-prev" in nic72_db["xpIds"], nic72_db
                    assert nic72_db["masteryLevels"] == ["practicing"], nic72_db
                    ctx_nic72.close()

                    results["scenarios"]["nic72_learning_mode_t21_t22_happy"] = {
                        "status": "PASS",
                        "zenSingleTimerZeroLives": True,
                        "allThreeFormatsKeyboardAndSwapVerified": True,
                        "hintWithoutAnswerLeak": True,
                        "repracticeAndOneClickErrorNotebookVerified": True,
                        "questionsTableUntouched": True,
                        "contrastT21LightDark": [t21_light_h1["ratio"], t21_dark_h1["ratio"]],
                        "contrastT22LightDark": [t22_light_h1["ratio"], t22_dark_h1["ratio"]],
                        "overflowPx": {"t21": t21_ov, "t22Badge": t22_badge_ov, "t22Done": t22_done_ov},
                    }

                    # 43. NIC-72 matriz de erros §7 (catálogo vazio G-04, offline sem cache vs com cache, ID inexistente e saída ← Sair preservando XP)
                    ctx_nic72_err = browser.new_context(viewport={"width": 1280, "height": 800})
                    page = ctx_nic72_err.new_page()
                    attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                    enter_local_mode(page, base_url)

                    # Catálogo vazio calmo (G-04 + guara-empty.svg + CTAs /config/ia e /estudar)
                    page.goto(f"{base_url}/estudar/aprender", wait_until="networkidle")
                    empty_sec = page.get_by_test_id("learning-empty-state")
                    empty_sec.wait_for()
                    assert empty_sec.locator("img").count() == 1
                    assert empty_sec.get_by_role("link", name="Configurar IA").get_attribute("href") == "/config/ia"
                    assert page.get_by_role("link", name="Voltar para Estudar").get_attribute("href") == "/estudar"
                    empty_ov_n72 = check_nic64_overflow(page, "nic72_empty")
                    assert_no_q18_terms(page, "nic72_empty")

                    # Offline sem cache ao tentar gerar reforço -> aviso amigável role="alert" único mantendo navegação
                    ctx_nic72_err.set_offline(True)
                    page.get_by_role("button", name="Gerar reforço com meus erros").click()
                    page.locator('[role="alert"]').wait_for()
                    assert page.locator('[role="alert"]').count() == 1
                    assert "sem conexão" in page.locator('[role="alert"]').first.inner_text().lower()
                    assert page.locator('[role="alert"]').get_by_role("link", name="Configurar IA").get_attribute("href") == "/config/ia"
                    ctx_nic72_err.set_offline(False)

                    # ID inexistente (/estudar/aprender/inexistente) -> fallback PT-BR -> /estudar/aprender
                    page.goto(f"{base_url}/estudar/aprender/inexistente", wait_until="networkidle")
                    page.get_by_test_id("learn-not-found").wait_for()
                    assert page.get_by_role("link", name="Voltar para Aprender").get_attribute("href") == "/estudar/aprender"
                    not_found_ov_n72 = check_nic64_overflow(page, "nic72_not_found")
                    page.get_by_role("link", name="Voltar para Aprender").click()
                    page.wait_for_url("**/estudar/aprender")

                    # Semeia XP prévio e lição cacheada, abre offline, sai com ← Sair em andamento preservando XP prévio
                    page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const nowIso = new Date().toISOString();
                          const req = indexedDB.open('guara_local_db');
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction(['xp_events', 'learning_lesson_cache'], 'readwrite');
                            tx.objectStore('xp_events').put({
                              id: 'xp-nic72-exit-keep', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, source: 'quick_log', amount: 30,
                              civilDate: nowIso.slice(0, 10), idempotencyKey: 'xp-nic72-exit-keep',
                              points: 30, reason: 'quick_log',
                            });
                            tx.objectStore('learning_lesson_cache').put({
                              id: 'lesson-nic72-exit', accountId: 'local', createdAt: nowIso, updatedAt: nowIso,
                              deletedAt: null, revision: 1, subjectId: 'subj-adm', topicId: 'top-limpe',
                              kind: 'core', title: 'Lição para saída segura', estimatedMinutes: 3,
                              cacheKey: 'core:subj-adm:top-limpe:exit',
                              cards: [{ id: 'ce1', title: 'Resumo', body: 'Conteúdo offline.' }],
                              exercises: [{
                                id: 'ee1', origin: 'learning_fixation', format: 'true_false',
                                prompt: 'Item de verificação.', options: ['Certo', 'Errado'],
                                correctAnswer: 'Certo', hint: 'Pista.',
                                explanationDetailed: 'Detalhado.', explanationConcise: 'Conciso.',
                              }],
                            });
                            tx.oncomplete = () => { db.close(); resolve(true); };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                          req.onerror = () => reject(req.error);
                        })"""
                    )
                    seed_single_exam(page, "exam-nic72-err", "PF Agente")
                    page.goto(f"{base_url}/estudar/aprender", wait_until="networkidle")
                    page.get_by_test_id("learning-open-lesson-lesson-nic72-exit").wait_for()
                    ctx_nic72_err.set_offline(True)
                    page.get_by_test_id("learning-open-lesson-lesson-nic72-exit").click()
                    page.wait_for_url("**/estudar/aprender/lesson-nic72-exit")
                    page.get_by_role("button", name="Começar exercícios").click()
                    page.get_by_role("button", name="Sair").click()
                    exit_dlg_n72 = page.get_by_role("dialog", name="Sair da micro-lição?")
                    exit_dlg_n72.wait_for()
                    exit_dlg_n72.get_by_role("button", name="Sair para Aprender").click()
                    page.wait_for_url("**/estudar/aprender")
                    ctx_nic72_err.set_offline(False)

                    kept_xp_after_exit = page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const req = indexedDB.open('guara_local_db');
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction(['xp_events', 'questions'], 'readonly');
                            const xpAll = tx.objectStore('xp_events').getAll();
                            const qCnt = tx.objectStore('questions').count();
                            tx.oncomplete = () => {
                              db.close();
                              resolve({
                                xpIds: xpAll.result.map(x => x.id),
                                questions: qCnt.result,
                              });
                            };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                          req.onerror = () => reject(req.error);
                        })"""
                    )
                    assert kept_xp_after_exit == {
                        "xpIds": ["xp-nic72-exit-keep"],
                        "questions": 0,
                    }, kept_xp_after_exit

                    assert_strict_world_copy(page, "nic72_error_matrix")
                    assert_no_forbidden_copy(page, forbidden_patterns, "nic72_error_matrix")
                    assert_no_q18_terms(page, "nic72_error_matrix")
                    ctx_nic72_err.close()

                    results["scenarios"]["nic72_learning_mode_t21_t22_error_matrix"] = {
                        "status": "PASS",
                        "emptyCatalogCalmVerified": True,
                        "offlineWithoutCacheSingleAlert": True,
                        "offlineWithCacheOpenedZen": True,
                        "notFoundFallbackVerified": True,
                        "exitMidLessonPreservedPreviousXp": True,
                        "questionsTableUntouched": True,
                        "overflowPx": {"empty": empty_ov_n72, "notFound": not_found_ov_n72},
                    }

                    # 44. NIC-77 fluxo feliz, paginação por cursor e isolamento AC-72 em T-23 e T-39
                    ctx_nic77 = browser.new_context(viewport={"width": 1280, "height": 800})
                    page = ctx_nic77.new_page()
                    attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                    enter_local_mode(page, base_url)
                    seed_single_exam(page, "exam-nic77", "TRF-3 Analista")

                    page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const baseMs = Date.parse('2027-01-02T12:00:00.000Z');
                          const baseIso = new Date(baseMs).toISOString();
                          const req = indexedDB.open('guara_local_db');
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction(['exam_packages', 'questions', 'subjects', 'topics'], 'readwrite');
                            tx.objectStore('subjects').put({
                              id: 'subj-nic77', accountId: 'local', createdAt: baseIso, updatedAt: baseIso,
                              deletedAt: null, revision: 1, canonicalKey: 'direito-administrativo-n77',
                              name: 'Direito Administrativo', weight: 'high',
                            });
                            tx.objectStore('topics').put({
                              id: 'top-nic77', accountId: 'local', createdAt: baseIso, updatedAt: baseIso,
                              deletedAt: null, revision: 1, subjectId: 'subj-nic77',
                              canonicalKey: 'direito-administrativo-n77:licitacoes',
                              name: 'Licitações', weight: 'high',
                            });
                            tx.objectStore('exam_packages').put({
                              id: 'pkg-nic77-on', accountId: 'local', createdAt: baseIso, updatedAt: baseIso,
                              deletedAt: null, revision: 1, title: 'TRF-3 Analista 2025', board: 'CEBRASPE',
                              year: 2025, agency: 'TRF-3', role: 'Analista Judiciário', level: 'superior',
                              format: 'cebraspe_tf', source: 'pdf_import', enabled: true, isRemovable: true,
                              questionCount: 24,
                            });
                            tx.objectStore('exam_packages').put({
                              id: 'pkg-nic77-off', accountId: 'local', createdAt: baseIso, updatedAt: baseIso,
                              deletedAt: null, revision: 1, title: 'PF Agente 2022', board: 'FGV',
                              year: 2022, agency: 'PF', role: 'Agente', level: 'superior',
                              format: 'multiple_choice_4', source: 'pdf_import', enabled: false, isRemovable: true,
                              questionCount: 1,
                            });
                            const qStore = tx.objectStore('questions');
                            for (let i = 1; i <= 24; i += 1) {
                              const iso = new Date(baseMs + i * 1000).toISOString();
                              const isSpecial = i === 1;
                              const isChanged = i === 2;
                              qStore.put({
                                id: `q-nic77-on-${String(i).padStart(2, '0')}`,
                                accountId: 'local',
                                createdAt: iso,
                                updatedAt: iso,
                                deletedAt: null,
                                revision: 1,
                                examPackageId: 'pkg-nic77-on',
                                questionNumber: i,
                                statement: isSpecial
                                  ? 'Sobre o Termo Exclusivo Cerrado Licitação em prova oficial ativa, julgue o item.'
                                  : `Questão oficial ${i} de Direito Administrativo para conferência de paginação.`,
                                alternatives: [
                                  { letter: 'C_TF', text: 'Certo' },
                                  { letter: 'E_TF', text: 'Errado' },
                                ],
                                officialAnswer: 'C_TF',
                                answerStatus: isChanged ? 'changed' : 'valid',
                                board: 'CEBRASPE',
                                boardKey: 'cebraspe',
                                year: 2025,
                                agency: 'TRF-3',
                                agencyKey: 'trf-3',
                                role: 'Analista Judiciário',
                                roleKey: 'analista-judiciario',
                                subjectId: 'subj-nic77',
                                topicId: 'top-nic77',
                                assetIds: [],
                                contentHash: String(i).padStart(64, 'a'),
                                canonicalKey: `exam:${String(i).padStart(64, 'a')}`,
                                origin: 'real_exam',
                              });
                            }
                            qStore.put({
                              id: 'q-nic77-off-01',
                              accountId: 'local',
                              createdAt: baseIso,
                              updatedAt: baseIso,
                              deletedAt: null,
                              revision: 1,
                              examPackageId: 'pkg-nic77-off',
                              questionNumber: 1,
                              statement: 'Termo Exclusivo Cerrado Licitação em prova oficial inativa e anulada.',
                              alternatives: [
                                { letter: 'A', text: 'Alfa' },
                                { letter: 'B', text: 'Beta' },
                              ],
                              answerStatus: 'annulled',
                              board: 'FGV',
                              boardKey: 'fgv',
                              year: 2022,
                              agency: 'PF',
                              agencyKey: 'pf',
                              role: 'Agente',
                              roleKey: 'agente',
                              assetIds: [],
                              contentHash: 'c'.repeat(64),
                              canonicalKey: `exam:${'c'.repeat(64)}`,
                              origin: 'real_exam',
                            });
                            qStore.put({
                              id: 'q-nic77-dirty-fixation',
                              accountId: 'local',
                              createdAt: baseIso,
                              updatedAt: new Date(baseMs + 999999).toISOString(),
                              deletedAt: null,
                              revision: 1,
                              examPackageId: 'pkg-nic77-on',
                              questionNumber: 99,
                              statement: 'Item de fixacao proibido com Termo Exclusivo Cerrado Licitação.',
                              alternatives: [
                                { letter: 'C_TF', text: 'Certo' },
                                { letter: 'E_TF', text: 'Errado' },
                              ],
                              officialAnswer: 'C_TF',
                              answerStatus: 'valid',
                              board: 'CEBRASPE',
                              boardKey: 'cebraspe',
                              year: 2025,
                              agency: 'TRF-3',
                              agencyKey: 'trf-3',
                              role: 'Analista Judiciário',
                              roleKey: 'analista-judiciario',
                              assetIds: [],
                              contentHash: 'd'.repeat(64),
                              canonicalKey: `exam:${'d'.repeat(64)}`,
                              origin: 'learning_fixation',
                            });
                            tx.oncomplete = () => { db.close(); resolve(true); };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                          req.onerror = () => reject(req.error);
                        })"""
                    )

                    # T-23: apenas pacotes ativos e somente origin === 'real_exam' (24 itens, 2 páginas)
                    page.goto(f"{base_url}/estudar/questoes", wait_until="networkidle")
                    page.get_by_test_id("question-search-count").wait_for()
                    page.wait_for_function(
                        "() => document.querySelector('[data-testid=\"question-search-count\"]')?.textContent?.includes('24 questões reais encontradas')"
                    )
                    t23_light_h1 = measure_contrast(page, "h1")
                    assert t23_light_h1["ratio"] >= 4.5, t23_light_h1
                    t23_ov = check_nic64_overflow(page, "nic77_t23_happy")
                    assert_strict_world_copy(page, "nic77_t23_happy")
                    assert_no_forbidden_copy(page, forbidden_patterns, "nic77_t23_happy")
                    assert_no_q18_terms(page, "nic77_t23_happy")

                    # Paginação determinística por cursor (Próxima -> Página 2 -> Anterior -> Página 1)
                    page.get_by_role("button", name="Próxima").click()
                    page.wait_for_function("() => document.body.innerText.includes('Página 2')")
                    assert page.get_by_test_id("questions-filter-results").locator("li").count() == 4
                    page.get_by_role("button", name="Anterior").click()
                    page.wait_for_function("() => document.body.innerText.includes('Página 1')")
                    assert page.get_by_test_id("questions-filter-results").locator("li").count() == 20

                    # Busca textual sem acento em T-23 (AC-72: exclui learning_fixation e pacote inativo)
                    page.get_by_label("Buscar questões reais").fill("termo exclusivo cerrado licitacao")
                    page.wait_for_function(
                        "() => document.querySelector('[data-testid=\"question-search-count\"]')?.textContent?.includes('1 questão real encontrada')"
                    )
                    t23_results_text = page.get_by_test_id("questions-filter-results").inner_text()
                    assert "prova oficial ativa" in t23_results_text
                    assert "Item de fixacao proibido" not in t23_results_text
                    assert "inativa e anulada" not in t23_results_text

                    # Tema escuro WCAG AA em T-23
                    page.evaluate("() => { document.documentElement.dataset.theme = 'dark'; }")
                    page.wait_for_timeout(350)
                    t23_dark_h1 = measure_contrast(page, "h1")
                    assert t23_dark_h1["ratio"] >= 4.5, t23_dark_h1
                    page.evaluate("() => { document.documentElement.dataset.theme = 'light'; }")
                    page.wait_for_timeout(200)

                    # T-39: inclui pacotes ativos e inativos (2 reais), mas nunca learning_fixation
                    page.goto(f"{base_url}/edital/provas", wait_until="networkidle")
                    page.get_by_test_id("question-search-count").wait_for()
                    page.wait_for_function(
                        "() => document.querySelector('[data-testid=\"question-search-count\"]')?.textContent?.includes('25 questões reais encontradas')"
                    )
                    t39_light_h1 = measure_contrast(page, "h1")
                    assert t39_light_h1["ratio"] >= 4.5, t39_light_h1
                    t39_ov = check_nic64_overflow(page, "nic77_t39_happy")
                    assert_strict_world_copy(page, "nic77_t39_happy")
                    assert_no_forbidden_copy(page, forbidden_patterns, "nic77_t39_happy")
                    assert_no_q18_terms(page, "nic77_t39_happy")

                    page.get_by_label("Buscar questões reais").fill("termo exclusivo cerrado licitacao")
                    page.wait_for_function(
                        "() => document.querySelector('[data-testid=\"question-search-count\"]')?.textContent?.includes('2 questões reais encontradas')"
                    )
                    t39_results_text = page.get_by_test_id("exam-bank-search-results").inner_text()
                    assert "prova oficial ativa" in t39_results_text
                    assert "inativa e anulada" in t39_results_text
                    assert "Item de fixacao proibido" not in t39_results_text

                    # Filtro combinado de status do gabarito = annulled -> 1 questão real
                    page.get_by_label("Filtrar por status do gabarito").select_option("annulled")
                    page.wait_for_function(
                        "() => document.querySelector('[data-testid=\"question-search-count\"]')?.textContent?.includes('1 questão real encontrada')"
                    )
                    assert "inativa e anulada" in page.get_by_test_id("exam-bank-search-results").inner_text()

                    page.evaluate("() => { document.documentElement.dataset.theme = 'dark'; }")
                    page.wait_for_timeout(350)
                    t39_dark_h1 = measure_contrast(page, "h1")
                    assert t39_dark_h1["ratio"] >= 4.5, t39_dark_h1

                    # 45. NIC-77 matriz obrigatória de Fluxo de Erros em Playwright
                    # URL corrompida em T-23
                    page.evaluate("() => { document.documentElement.dataset.theme = 'light'; }")
                    page.goto(
                        f"{base_url}/estudar/questoes?yearFrom=abc&status=invalido&cursor=$$$",
                        wait_until="networkidle",
                    )
                    page.wait_for_function(
                        "() => document.querySelector('[data-testid=\"question-search-count\"]')?.textContent?.includes('24 questões reais encontradas')"
                    )
                    assert "NaN" not in page.inner_text("body")

                    # Ano inválido em T-23 (yearFrom > yearTo e ano 1800) -> 1 role="alert" único mantendo lista anterior
                    page.get_by_label("Ano final").fill("2025")
                    page.get_by_label("Ano inicial").fill("2026")
                    page.locator('[role="alert"]').wait_for()
                    assert page.locator('[role="alert"]').count() == 1
                    assert "24 questões reais encontradas" in page.get_by_test_id("question-search-count").inner_text()
                    page.get_by_label("Ano inicial").fill("1800")
                    assert page.locator('[role="alert"]').count() == 1
                    assert "24 questões reais encontradas" in page.get_by_test_id("question-search-count").inner_text()

                    # Zero resultados calmo G-04 + Limpar filtros + entrada ReDoS literal em T-23
                    page.get_by_label("Ano inicial").fill("")
                    page.get_by_label("Ano final").fill("")
                    page.get_by_label("Buscar questões reais").fill("(a+)+$")
                    page.wait_for_function(
                        "() => document.querySelector('[data-testid=\"question-search-count\"]')?.textContent?.includes('0 questões reais encontradas')"
                    )
                    t23_empty = page.get_by_test_id("questions-filter-empty")
                    t23_empty.wait_for()
                    assert t23_empty.locator("img").count() == 1
                    t23_empty.get_by_role("button", name="Limpar filtros").click()
                    page.wait_for_function(
                        "() => document.querySelector('[data-testid=\"question-search-count\"]')?.textContent?.includes('24 questões reais encontradas')"
                    )
                    t23_err_ov = check_nic64_overflow(page, "nic77_t23_error")

                    # URL corrompida em T-39
                    page.goto(f"{base_url}/edital/provas?year=xyz&status=invalido&cursor=$$$", wait_until="networkidle")
                    page.wait_for_function(
                        "() => document.querySelector('[data-testid=\"question-search-count\"]')?.textContent?.includes('25 questões reais encontradas')"
                    )
                    assert "NaN" not in page.inner_text("body")

                    # Ano inválido em T-39
                    page.get_by_label("Ano inicial").fill("1800")
                    page.locator('[role="alert"]').wait_for()
                    assert page.locator('[role="alert"]').count() == 1
                    assert "25 questões reais encontradas" in page.get_by_test_id("question-search-count").inner_text()
                    page.get_by_label("Ano inicial").fill("")

                    # Zero resultados calmo G-04 + Limpar filtros em T-39
                    page.get_by_label("Buscar questões reais").fill("zzzinexistentenic77xxx")
                    page.wait_for_function(
                        "() => document.querySelector('[data-testid=\"question-search-count\"]')?.textContent?.includes('0 questões reais encontradas')"
                    )
                    t39_empty = page.get_by_test_id("exam-bank-search-empty")
                    t39_empty.wait_for()
                    assert t39_empty.locator("img").count() == 1
                    t39_empty.get_by_role("button", name="Limpar filtros").click()
                    page.wait_for_function(
                        "() => document.querySelector('[data-testid=\"question-search-count\"]')?.textContent?.includes('25 questões reais encontradas')"
                    )
                    t39_err_ov = check_nic64_overflow(page, "nic77_t39_error")
                    assert_strict_world_copy(page, "nic77_error_matrix")
                    assert_no_forbidden_copy(page, forbidden_patterns, "nic77_error_matrix")
                    assert_no_q18_terms(page, "nic77_error_matrix")

                    ctx_nic77.close()

                    results["scenarios"]["nic77_question_search_happy_and_ac72"] = {
                        "status": "PASS",
                        "t23EnabledOnlyAndAc72Verified": True,
                        "t23CursorPaginationVerified": True,
                        "t39AllPackagesAndAc72Verified": True,
                        "combinedStatusFilterVerified": True,
                        "contrastT23LightDark": [t23_light_h1["ratio"], t23_dark_h1["ratio"]],
                        "contrastT39LightDark": [t39_light_h1["ratio"], t39_dark_h1["ratio"]],
                        "overflowPx": {"t23": t23_ov, "t39": t39_ov},
                    }
                    results["scenarios"]["nic77_question_search_error_matrix"] = {
                        "status": "PASS",
                        "corruptedUrlsRecoveredWithoutNaN": True,
                        "invalidYearSingleAlertPreservedList": True,
                        "redosLiteralSearchInstant": True,
                        "calmEmptyStateAndClearFiltersVerified": True,
                        "overflowPx": {"t23Error": t23_err_ov, "t39Error": t39_err_ov},
                    }

                    # 46 & 47. NIC-78 matriz obrigatória de Fluxo de Erros + fluxo feliz e reenvio em T-39
                    def count_nic78_stores(target_page: Page) -> dict[str, int]:
                        return target_page.evaluate(
                            """() => new Promise((resolve, reject) => {
                              const req = indexedDB.open('guara_local_db');
                              req.onerror = () => reject(req.error);
                              req.onsuccess = () => {
                                const db = req.result;
                                const tx = db.transaction(['exam_packages', 'questions', 'activities'], 'readonly');
                                const out = {};
                                let pending = 3;
                                for (const name of ['exam_packages', 'questions', 'activities']) {
                                  const countReq = tx.objectStore(name).count();
                                  countReq.onsuccess = () => {
                                    out[name] = countReq.result;
                                    pending -= 1;
                                    if (pending === 0) {
                                      db.close();
                                      resolve(out);
                                    }
                                  };
                                  countReq.onerror = () => { db.close(); reject(countReq.error); };
                                }
                              };
                            })"""
                        )

                    ctx_nic78 = browser.new_context(viewport={"width": 1280, "height": 800})
                    page = ctx_nic78.new_page()
                    attach_monitors(page, base_url, console_errors, page_errors, external_requests)
                    enter_local_mode(page, base_url)
                    seed_single_exam(page, "exam-nic78", "TRF-3 Analista")

                    seeded_stmt = (
                        "A competência administrativa é irrenunciável salvo delegação legal."
                    )
                    page.evaluate(
                        """(stmt) => new Promise((resolve, reject) => {
                          const iso = '2027-01-02T14:00:00.000Z';
                          const req = indexedDB.open('guara_local_db');
                          req.onerror = () => reject(req.error);
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction(['exam_packages', 'questions'], 'readwrite');
                            tx.objectStore('exam_packages').put({
                              id: 'pkg-nic78-seed',
                              accountId: 'local',
                              createdAt: iso,
                              updatedAt: iso,
                              deletedAt: null,
                              revision: 1,
                              title: 'PF Agente 2024',
                              board: 'CEBRASPE',
                              year: 2024,
                              agency: 'PF',
                              role: 'Agente',
                              level: 'superior',
                              format: 'cebraspe_tf',
                              source: 'manual',
                              enabled: true,
                              isRemovable: true,
                              questionCount: 1,
                            });
                            tx.objectStore('questions').put({
                              id: 'q-nic78-seed-01',
                              accountId: 'local',
                              createdAt: iso,
                              updatedAt: iso,
                              deletedAt: null,
                              revision: 1,
                              examPackageId: 'pkg-nic78-seed',
                              questionNumber: 1,
                              statement: stmt,
                              alternatives: [
                                { letter: 'C_TF', text: 'Certo' },
                                { letter: 'E_TF', text: 'Errado' },
                              ],
                              officialAnswer: 'C_TF',
                              answerStatus: 'valid',
                              board: 'CEBRASPE',
                              boardKey: 'cebraspe',
                              year: 2024,
                              agency: 'PF',
                              agencyKey: 'pf',
                              role: 'Agente',
                              roleKey: 'agente',
                              assetIds: [],
                              contentHash: 'e'.repeat(64),
                              canonicalKey: `exam:${'e'.repeat(64)}`,
                              origin: 'real_exam',
                            });
                            tx.oncomplete = () => { db.close(); resolve(true); };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                        })""",
                        seeded_stmt,
                    )

                    page.goto(f"{base_url}/edital/provas", wait_until="networkidle")
                    page.get_by_role("button", name="Importar lote (JSON/CSV)").wait_for()
                    initial_counts = count_nic78_stores(page)
                    assert initial_counts["exam_packages"] == 1, initial_counts
                    assert initial_counts["questions"] == 1, initial_counts
                    assert initial_counts["activities"] == 0, initial_counts

                    page.get_by_role("button", name="Importar lote (JSON/CSV)").click()
                    dialog = page.get_by_role("dialog")
                    dialog.get_by_role("heading", name="Importar lote (JSON/CSV)").wait_for()
                    file_input = dialog.get_by_label("Arquivo JSON ou CSV")

                    with tempfile.TemporaryDirectory() as tmp_dir:
                        tmp_path = Path(tmp_dir)
                        empty_json = tmp_path / "vazio.json"
                        empty_json.write_bytes(b"")
                        invalid_ext = tmp_path / "notas.txt"
                        invalid_ext.write_text("conteudo invalido", encoding="utf-8")
                        malformed_json = tmp_path / "quebrado.json"
                        malformed_json.write_text("{json quebrado", encoding="utf-8")
                        over_500_json = tmp_path / "acima-500.json"
                        over_500_items = [
                            {
                                "board": "FGV",
                                "agency": "TRF-3",
                                "role": "Analista",
                                "year": 2025,
                                "format": "cebraspe_tf",
                                "officialAnswer": "C_TF",
                                "statement": f"Questão {i + 1} excedendo limite do lote.",
                            }
                            for i in range(501)
                        ]
                        over_500_json.write_text(
                            json.dumps(over_500_items, ensure_ascii=False),
                            encoding="utf-8",
                        )
                        over_5mb_json = tmp_path / "acima-5mb.json"
                        over_5mb_json.write_bytes(b" " * (5 * 1024 * 1024 + 32))

                        # 1a. Arquivo vazio
                        file_input.set_input_files(str(empty_json))
                        dialog.locator('[role="alert"]').wait_for()
                        assert dialog.locator('[role="alert"]').count() == 1
                        assert file_input.input_value() == ""

                        # 1b. Extensão inválida
                        file_input.set_input_files(str(invalid_ext))
                        dialog.locator('[role="alert"]').wait_for()
                        assert dialog.locator('[role="alert"]').count() == 1
                        assert file_input.input_value() == ""

                        # 1c. Arquivo JSON malformado
                        file_input.set_input_files(str(malformed_json))
                        dialog.get_by_role("button", name="Gerar prévia").click()
                        dialog.locator('[role="alert"]').wait_for()
                        assert dialog.locator('[role="alert"]').count() == 1
                        assert file_input.input_value() == ""

                        # 1d. Textarea JSON malformado
                        dialog.get_by_label("Conteúdo JSON ou CSV").fill("{invalido")
                        dialog.get_by_role("button", name="Gerar prévia").click()
                        dialog.locator('[role="alert"]').wait_for()
                        assert dialog.locator('[role="alert"]').count() == 1
                        dialog.get_by_label("Conteúdo JSON ou CSV").fill("")

                        # 2a. > 500 itens
                        file_input.set_input_files(str(over_500_json))
                        dialog.get_by_role("button", name="Gerar prévia").click()
                        dialog.locator('[role="alert"]').wait_for()
                        assert dialog.locator('[role="alert"]').count() == 1
                        assert "500" in dialog.locator('[role="alert"]').inner_text()
                        assert file_input.input_value() == ""

                        # 2b. > 5 MB
                        file_input.set_input_files(str(over_5mb_json))
                        dialog.locator('[role="alert"]').wait_for()
                        assert dialog.locator('[role="alert"]').count() == 1
                        assert "5 MB" in dialog.locator('[role="alert"]').inner_text()
                        assert file_input.input_value() == ""

                    after_error_counts = count_nic78_stores(page)
                    assert after_error_counts == initial_counts, (initial_counts, after_error_counts)
                    assert_strict_world_copy(page, "nic78_error_matrix")
                    assert_no_forbidden_copy(page, forbidden_patterns, "nic78_error_matrix")
                    assert_no_q18_terms(page, "nic78_error_matrix")
                    results["scenarios"]["nic78_batch_import_error_matrix"] = {
                        "status": "PASS",
                        "emptyAndExtensionAndMalformedRejectedSingleAlert": True,
                        "over500AndOver5MbRejectedSingleAlert": True,
                        "fileInputClearedAfterErrors": True,
                        "zeroWritesConfirmed": True,
                    }

                    # 3. Lote misto (nova + duplicata alias CESPE->CEBRASPE + learning_fixation + XSS)
                    new_batch_item = {
                        "board": "CESPE/UnB",
                        "agency": "TRF-3",
                        "role": "Analista Judiciário",
                        "year": 2025,
                        "subject": "Direito Administrativo",
                        "topic": "Atos Administrativos",
                        "format": "cebraspe_tf",
                        "officialAnswer": "C_TF",
                        "answerStatus": "valid",
                        "origin": "real_exam",
                        "statement": (
                            "O princípio da autotutela permite à administração rever atos ilegais em lote."
                        ),
                    }
                    mixed_batch = [
                        new_batch_item,
                        {
                            "board": "CESPE",
                            "agency": "PF",
                            "role": "Agente",
                            "year": 2024,
                            "format": "cebraspe_tf",
                            "officialAnswer": "C_TF",
                            "answerStatus": "valid",
                            "origin": "real_exam",
                            "statement": seeded_stmt,
                        },
                        {
                            "board": "FGV",
                            "agency": "TCU",
                            "role": "Auditor",
                            "year": 2025,
                            "format": "cebraspe_tf",
                            "officialAnswer": "C_TF",
                            "answerStatus": "valid",
                            "origin": "learning_fixation",
                            "statement": "Exercício de fixação proibido no banco real.",
                        },
                        {
                            "board": "FGV",
                            "agency": "TRF-3",
                            "role": "Analista Judiciário",
                            "year": 2025,
                            "format": "cebraspe_tf",
                            "officialAnswer": "C_TF",
                            "answerStatus": "valid",
                            "origin": "real_exam",
                            "statement": "<script>window.__guaraXss = true</script>",
                        },
                    ]
                    dialog.get_by_label("Conteúdo JSON ou CSV").fill(
                        json.dumps(mixed_batch, ensure_ascii=False)
                    )
                    dialog.get_by_role("button", name="Gerar prévia").click()
                    preview_summary = dialog.get_by_test_id("batch-import-preview-summary")
                    preview_summary.wait_for()
                    assert "1 nova · 1 duplicada ignorada · 2 inválidas" in preview_summary.inner_text()
                    dialog_text = dialog.inner_text()
                    assert "CESPE/UnB → CEBRASPE" in dialog_text
                    assert "CESPE → CEBRASPE" in dialog_text
                    assert page.evaluate("window.__guaraXss === undefined") is True
                    assert dialog.locator("script").count() == 0

                    # Zero gravações durante previewOnly: true
                    preview_counts = count_nic78_stores(page)
                    assert preview_counts == initial_counts, (initial_counts, preview_counts)

                    # WCAG 2.2 AA claro/escuro e overflow 0 px com prévia aberta
                    nic78_light_h2 = measure_contrast(page, '[role="dialog"] h2')
                    assert (nic78_light_h2["ratio"] or 0) >= 4.5, nic78_light_h2
                    nic78_preview_ov = check_nic64_overflow(page, "nic78_preview_light")
                    page.evaluate("() => { document.documentElement.dataset.theme = 'dark'; }")
                    page.wait_for_timeout(350)
                    nic78_dark_h2 = measure_contrast(page, '[role="dialog"] h2')
                    assert (nic78_dark_h2["ratio"] or 0) >= 4.5, nic78_dark_h2
                    page.evaluate("() => { document.documentElement.dataset.theme = 'light'; }")
                    page.wait_for_timeout(200)
                    assert_strict_world_copy(page, "nic78_preview")
                    assert_no_forbidden_copy(page, forbidden_patterns, "nic78_preview")
                    assert_no_q18_terms(page, "nic78_preview")

                    # Confirmação explícita (grava somente 1 real válida + G-03 + invalida busca)
                    dialog.get_by_role("button", name="Confirmar importação (1)").click()
                    result_el = dialog.get_by_test_id("batch-import-result")
                    result_el.wait_for()
                    assert "1 questão adicionada · 1 duplicada ignorada" in result_el.inner_text()
                    dialog.get_by_role("button", name="Concluir").click()
                    dialog.wait_for(state="hidden")

                    after_commit_counts = count_nic78_stores(page)
                    assert after_commit_counts["questions"] == 2, after_commit_counts
                    assert after_commit_counts["activities"] == 1, after_commit_counts
                    origins_and_activities = page.evaluate(
                        """() => new Promise((resolve, reject) => {
                          const req = indexedDB.open('guara_local_db');
                          req.onerror = () => reject(req.error);
                          req.onsuccess = () => {
                            const db = req.result;
                            const tx = db.transaction(['questions', 'activities'], 'readonly');
                            const qReq = tx.objectStore('questions').getAll();
                            const aReq = tx.objectStore('activities').getAll();
                            let done = 0;
                            const data = {};
                            const finish = () => {
                              done += 1;
                              if (done === 2) { db.close(); resolve(data); }
                            };
                            qReq.onsuccess = () => { data.questions = qReq.result; finish(); };
                            aReq.onsuccess = () => { data.activities = aReq.result; finish(); };
                            tx.onerror = () => { db.close(); reject(tx.error); };
                          };
                        })"""
                    )
                    assert all(q["origin"] == "real_exam" for q in origins_and_activities["questions"])
                    assert origins_and_activities["activities"][0]["label"] == "Importação de lote"
                    assert origins_and_activities["activities"][0]["status"] == "completed"

                    # Busca T-39 reflete imediatamente a nova questão real
                    page.get_by_label("Buscar questões reais").fill("autotutela")
                    page.wait_for_function(
                        "() => document.querySelector('[data-testid=\"question-search-count\"]')?.textContent?.includes('1 questão real encontrada')"
                    )
                    assert "atos ilegais em lote" in page.get_by_test_id("exam-bank-search-results").inner_text()
                    assert "Exercício de fixação proibido" not in page.inner_text("body")
                    assert page.evaluate("window.__guaraXss === undefined") is True

                    # 4. Reenvio do mesmo lote -> 0 novas e botão desabilitado
                    page.get_by_role("button", name="Importar lote (JSON/CSV)").click()
                    dialog = page.get_by_role("dialog")
                    dialog.get_by_label("Conteúdo JSON ou CSV").fill(
                        json.dumps([new_batch_item], ensure_ascii=False)
                    )
                    dialog.get_by_role("button", name="Gerar prévia").click()
                    resubmit_summary = dialog.get_by_test_id("batch-import-preview-summary")
                    resubmit_summary.wait_for()
                    assert "0 novas · 1 duplicada ignorada · 0 inválidas" in resubmit_summary.inner_text()
                    assert dialog.get_by_role("button", name="Confirmar importação (0)").is_disabled()
                    dialog.get_by_role("button", name="Cancelar").click()
                    dialog.wait_for(state="hidden")

                    assert count_nic78_stores(page)["questions"] == 2
                    ctx_nic78.close()

                    results["scenarios"]["nic78_batch_import_happy_and_resubmit"] = {
                        "status": "PASS",
                        "mixedBatchCountsAndAliasVerified": True,
                        "xssNotExecuted": True,
                        "zeroWritesDuringPreview": True,
                        "activityLoggedInG03": True,
                        "searchInvalidatedAndUpdated": True,
                        "resubmitDisabledWithZeroNew": True,
                        "contrastDialogLightDark": [nic78_light_h2["ratio"], nic78_dark_h2["ratio"]],
                        "overflowPx": nic78_preview_ov,
                    }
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
