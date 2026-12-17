/* ============================================================
   EDDIECOOL — GEDEELD MENU EN FOOTER
   Eén plek voor de navigatie en footer van alle pagina's.

   Gebruik: zet op de plek waar het menu moet komen
       <script src="site-layout.js"></script>
   Optioneel een extra regel in de footer:
       <script src="site-layout.js" data-footer-note="Tekst"></script>
   ============================================================ */
(function () {
    'use strict';

    /* Menu-items: [bestand, label] */
    var MENU = [
        ['index.html', '🏠 Home'],
        ['projects.html', '✨ Projecten'],
        ['ai_gallery.html', '🖼️ Galerij'],
        ['muziek.html', '🎵 Muziek'],
        ['AI_Apps_vibe-coding.html', '⚡ AI Apps vibe-coding'],
        ['AI_Games.html', '🎮 AI Games'],
        ['about.html', 'ℹ️ Over Mij'],
        ['contact.html', '📧 Contact']
    ];

    /* Footer-links: [bestand, label] */
    var FOOTER = [
        ['index.html', 'Home'],
        ['toolkit.html', 'AI-toolkit'],
        ['vibe-coding-manifest.html', 'Vibe Coding-manifest'],
        ['contact.html', 'Contact']
    ];

    /* Subpagina's die onder een menu-item vallen */
    var PARENT = {
        'vibe-coding-manifest.html': 'ai_apps_vibe-coding.html',
        'toolkit.html': 'index.html'
    };

    var script = document.currentScript;

    function currentFile() {
        var name = decodeURIComponent(window.location.pathname.split('/').pop() || '');
        if (!name) name = 'index.html';
        if (name.indexOf('.') === -1) name += '.html'; /* GitHub Pages: /AI_Games → AI_Games.html */
        return name.toLowerCase();
    }

    function escapeHtml(text) {
        return String(text)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    var file = currentFile();
    var activeFile = PARENT[file] || file;

    /* ─── MENU + SKIP-LINK ─────────────────────────────────── */
    function buildNav() {
        var items = MENU.map(function (item) {
            var isActive = item[0].toLowerCase() === activeFile;
            var attrs = isActive ? ' class="active" aria-current="page"' : '';
            return '<li><a href="' + item[0] + '"' + attrs + '>' + item[1] + '</a></li>';
        }).join('');

        return '<a class="skip-link" href="#main-content">Ga naar hoofdinhoud</a>' +
            '<nav class="site-nav" aria-label="Hoofdmenu">' +
            '<div class="logo"><a href="index.html">' +
            '<img src="images/logo.png" alt="Eddiecool – naar de homepage" class="logo-img">' +
            '</a></div>' +
            '<button type="button" class="hamburger" aria-label="Menu openen" aria-expanded="false" aria-controls="site-menu">&#9776;</button>' +
            '<ul class="menu" id="site-menu">' + items + '</ul>' +
            '</nav>';
    }

    function insertNav() {
        var html = buildNav();
        if (script && script.parentNode) {
            script.insertAdjacentHTML('beforebegin', html);
        } else {
            var host = document.querySelector('.page-wrapper') || document.body;
            host.insertAdjacentHTML('afterbegin', html);
        }
        wireMenu();
    }

    function wireMenu() {
        var nav = document.querySelector('nav.site-nav');
        if (!nav) return;
        var button = nav.querySelector('.hamburger');
        var menu = nav.querySelector('.menu');

        function setOpen(open) {
            menu.classList.toggle('active', open);
            button.setAttribute('aria-expanded', open ? 'true' : 'false');
            button.setAttribute('aria-label', open ? 'Menu sluiten' : 'Menu openen');
        }

        button.addEventListener('click', function () {
            setOpen(!menu.classList.contains('active'));
        });

        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && menu.classList.contains('active')) {
                setOpen(false);
                button.focus();
            }
        });
    }

    /* ─── MAIN-ANKER & FOOTER ──────────────────────────────── */
    function finalizePage() {
        var mainEl = document.querySelector('main');
        var skipEl = document.querySelector('a.skip-link');
        if (mainEl) {
            if (!mainEl.id) mainEl.id = 'main-content';
            if (skipEl) skipEl.setAttribute('href', '#' + mainEl.id);
        }

        if (document.querySelector('footer.site-footer')) return;

        var note = script ? script.getAttribute('data-footer-note') : '';
        var links = FOOTER.map(function (item) {
            var isCurrent = item[0].toLowerCase() === file;
            var attrs = isCurrent ? ' aria-current="page"' : '';
            return '<li><a href="' + item[0] + '"' + attrs + '>' + item[1] + '</a></li>';
        }).join('');

        var html = '<footer class="site-footer">' +
            (note ? '<p class="site-footer-note">' + escapeHtml(note) + '</p>' : '') +
            '<ul class="site-footer-links">' + links + '</ul>' +
            '<p class="site-footer-copy">&copy; ' + new Date().getFullYear() + ' Eddiecool · AI Speelplaats</p>' +
            '</footer>';

        var host = document.querySelector('.page-wrapper') || document.body;
        host.insertAdjacentHTML('beforeend', html);
    }

    insertNav();

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', finalizePage);
    } else {
        finalizePage();
    }
})();
