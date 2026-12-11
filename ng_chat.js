(function installNgChat() {
    var TEAMS_HOST = 'teams.cloud.microsoft';
    if (location.hostname !== TEAMS_HOST) return;
    if (window.__teamsNgChat) window.__teamsNgChat.uninstall();
    var APP_URL = '__NG_CHAT_URL__';
    var LABEL = 'myIstra NG';
    var ITEM_ID = 'teams-ng-chat-item';
    var BUTTON_ID = 'teams-ng-chat-button';
    var BADGE_ID = 'teams-ng-chat-badge';
    var VIEW_ID = 'teams-ng-chat-view';
    var STYLE_ID = 'teams-ng-chat-style';
    var TOOLBAR_ID = 'teams-ng-chat-toolbar';
    var OPEN_WINDOW_ID = 'teams-ng-chat-open-window';
    var RELOAD_ID = 'teams-ng-chat-reload';
    var LOAD_ERROR_ID = 'teams-ng-chat-load-error';
    var WINDOW_ERROR_ID = 'teams-ng-chat-window-error';
    var OPEN_ATTRIBUTE = 'data-teams-ng-chat-open';
    var RAIL_SELECTOR = '[data-tid="app-bar-wrapper"]';
    var RAIL_END_SELECTOR = '[data-tid="app-bar-overflow"]';
    var MORE_APPS_SELECTOR = '[data-tid="appbar-flyout-button"]';
    var RAIL_BUTTON_SELECTOR = RAIL_SELECTOR + ' button';
    var PRESSED_RAIL_BUTTON_SELECTOR = RAIL_SELECTOR + ' button[aria-pressed="true"]';
    var RAIL_SELECTION_INDICATOR_SELECTOR = RAIL_SELECTOR + ' > div > div[style*="translate"]';
    var DISPLAYED_CONVERSATION = '__teamsAssistantDisplayedConversation';
    var TERMINAL_TOGGLES = ['#codex-terminal-toggle', '#claude-terminal-toggle'];
    var CHECK_MS = 1000;
    var MAX_BADGE_COUNT = 99;
    var UNCOUNTED_ATTRIBUTE = 'data-uncounted';
    var UNCOUNTED_LABEL = LABEL + ' (unread messages)';
    var TEAMS_TITLE_SUFFIX = ' | Microsoft Teams';
    var TEAMS_UNREAD_PREFIX = /^\(\d+\)\s*/;
    var REQUEST_BINDING = '__teamsNgChatRequest';
    var NOTIFICATION_TAG_PREFIX = 'teams-ng-chat-';
    var SILENT_NOTIFICATION_TYPE = 'ng-chat';
    var LINE_BREAKS = /[\r\n]+/;
    var FRAME_PERMISSIONS = 'microphone; camera; autoplay; clipboard-read; clipboard-write; display-capture; fullscreen';
    var SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
    var BUBBLE_PATH = 'M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-8l-4.5 3.5V17H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z';
    var OPEN_SELECTOR = 'body[' + OPEN_ATTRIBUTE + ']';
    var STYLES = [
        '#' + ITEM_ID + '{width:100%;flex-shrink:0;}',
        '#' + BUTTON_ID + '{position:relative;display:flex;align-items:center;justify-content:center;box-sizing:border-box;width:100%;height:44px;' +
            'padding:0;border:0;background:transparent;cursor:pointer;color:var(--colorNeutralForeground3,#adadad);}',
        '#' + BUTTON_ID + ':hover{color:var(--colorNeutralForeground3Hover,#d6d6d6);}',
        '#' + BUTTON_ID + '[aria-pressed="true"]{color:var(--colorNeutralForeground3BrandSelected,#7f85f5);}',
        '#' + BUTTON_ID + '[aria-pressed="true"] path{fill:currentColor;fill-opacity:0.25;}',
        '#' + BADGE_ID + '{position:absolute;top:5px;left:38px;box-sizing:border-box;min-width:16px;height:16px;padding:0 4px;border-radius:8px;' +
            'background:var(--colorPaletteRedBackground3,#c4314b);color:#fff;font:600 10px/16px "Segoe UI",sans-serif;text-align:center;pointer-events:none;}',
        '#' + BADGE_ID + '[hidden]{display:none;}',
        '#' + BADGE_ID + '[' + UNCOUNTED_ATTRIBUTE + ']{top:8px;left:40px;min-width:10px;width:10px;height:10px;padding:0;}',
        '#' + BUTTON_ID + '[aria-pressed="true"]::before{content:"";position:absolute;left:2px;top:4px;bottom:4px;width:2px;border-radius:2px;background:currentColor;}',
        OPEN_SELECTOR + ' ' + PRESSED_RAIL_BUTTON_SELECTOR + ':not(#' + BUTTON_ID + '){' +
            '--colorNeutralForeground3BrandSelected:var(--colorNeutralForeground3);}',
        OPEN_SELECTOR + ' ' + RAIL_SELECTION_INDICATOR_SELECTOR + '{visibility:hidden !important;}',
        TERMINAL_TOGGLES.map(function(toggle) { return OPEN_SELECTOR + ' ' + toggle; }).join(',') + '{display:none !important;}',
        '#' + VIEW_ID + '{position:fixed;right:0;bottom:0;z-index:10;visibility:hidden;display:flex;flex-direction:column;' +
            'background:var(--colorNeutralBackground1,#1f1f1f);color:var(--colorNeutralForeground1,#fff);font:14px "Segoe UI",sans-serif;}',
        OPEN_SELECTOR + ' #' + VIEW_ID + '{visibility:visible;}',
        '#' + VIEW_ID + ' iframe{display:block;flex:1;min-height:0;width:100%;border:0;}',
        '#' + TOOLBAR_ID + '{display:flex;align-items:center;gap:12px;padding:8px 16px;flex-shrink:0;border-bottom:1px solid var(--colorNeutralStroke1,#666);}',
        '#' + TOOLBAR_ID + ' strong{margin-right:auto;}',
        '#' + TOOLBAR_ID + ' button{padding:6px 12px;border:1px solid var(--colorNeutralStroke1,#666);border-radius:4px;' +
            'background:var(--colorNeutralBackground1,#1f1f1f);color:var(--colorNeutralForeground1,#fff);font:inherit;cursor:pointer;}',
        '#' + TOOLBAR_ID + ' button:hover{background:var(--colorNeutralBackground1Hover,#383838);}',
        '#' + TOOLBAR_ID + ' button:focus-visible{outline:2px solid var(--colorStrokeFocus2,#a6a7ff);outline-offset:2px;}',
        '#' + TOOLBAR_ID + ' button:disabled{color:var(--colorNeutralForegroundDisabled,#aaa);background:var(--colorNeutralBackgroundDisabled,#333);cursor:default;}',
        '#' + LOAD_ERROR_ID + '{padding:24px;overflow-wrap:anywhere;}',
        '#' + VIEW_ID + ' [hidden]{display:none;}',
    ].join('\n');
    var opened = null;
    var chatTitle = null;
    var teamsTitle = document.title;
    var shownTitle = null;
    var notifications = {};

    function svgElement(name, attributes) {
        var element = document.createElementNS(SVG_NAMESPACE, name);
        Object.keys(attributes).forEach(function(key) { element.setAttribute(key, attributes[key]); });
        return element;
    }

    function icon() {
        var svg = svgElement('svg', {width: '24', height: '24', viewBox: '0 0 24 24', 'aria-hidden': 'true'});
        svg.append(svgElement('path', {d: BUBBLE_PATH, fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linejoin': 'round'}));
        var text = svgElement('text', {x: '12', y: '13.6', 'text-anchor': 'middle', 'font-size': '7.5', 'font-weight': '700', 'font-family': 'Segoe UI, sans-serif', fill: 'currentColor'});
        text.textContent = 'NG';
        svg.append(text);
        return svg;
    }

    var item = document.createElement('div');
    item.id = ITEM_ID;
    var button = document.createElement('button');
    button.id = BUTTON_ID;
    button.type = 'button';
    button.title = LABEL;
    button.setAttribute('aria-label', LABEL);
    button.setAttribute('aria-pressed', 'false');
    button.append(icon());
    var badge = document.createElement('span');
    badge.id = BADGE_ID;
    badge.setAttribute('hidden', '');
    button.append(badge);
    item.append(button);

    var view = document.createElement('div');
    view.id = VIEW_ID;
    var toolbar = document.createElement('div');
    toolbar.id = TOOLBAR_ID;
    var title = document.createElement('strong');
    title.textContent = LABEL;
    var windowError = document.createElement('span');
    windowError.id = WINDOW_ERROR_ID;
    windowError.setAttribute('role', 'status');
    windowError.setAttribute('hidden', '');
    windowError.textContent = 'Could not open the browser window. Try again.';
    var reloadButton = document.createElement('button');
    reloadButton.id = RELOAD_ID;
    reloadButton.type = 'button';
    reloadButton.textContent = 'Reload';
    var openWindowButton = document.createElement('button');
    openWindowButton.id = OPEN_WINDOW_ID;
    openWindowButton.type = 'button';
    openWindowButton.textContent = 'Open in window';
    openWindowButton.title = 'Open myIstra NG in a new browser window';
    toolbar.append(title, windowError, reloadButton, openWindowButton);
    var loadError = document.createElement('div');
    loadError.id = LOAD_ERROR_ID;
    loadError.setAttribute('role', 'alert');
    loadError.setAttribute('hidden', '');
    var frame = document.createElement('iframe');
    frame.title = LABEL;
    frame.setAttribute('allow', FRAME_PERMISSIONS);
    frame.src = APP_URL;
    view.append(toolbar, loadError, frame);

    function showLoadError(error) {
        loadError.textContent = error ? 'Could not load ' + LABEL + ' at ' + APP_URL + ' (' + error + '). Use Reload to try again.' : '';
        if (error) loadError.removeAttribute('hidden');
        else loadError.setAttribute('hidden', '');
    }

    function windowOpened(success) {
        openWindowButton.disabled = false;
        if (success) windowError.setAttribute('hidden', '');
        else windowError.removeAttribute('hidden');
    }

    reloadButton.addEventListener('click', function() {
        showLoadError(null);
        frame.remove();
        frame.src = APP_URL;
        view.append(frame);
    });
    openWindowButton.addEventListener('click', function() {
        openWindowButton.disabled = true;
        windowError.setAttribute('hidden', '');
        request({openWindow: true});
    });

    function displayedConversationId() {
        var read = window[DISPLAYED_CONVERSATION];
        if (typeof read !== 'function') return null;
        try {
            return read().conversationId || null;
        } catch (ex) {
            return null;
        }
    }

    function pressedRailButton() {
        var pressed = Array.from(document.querySelectorAll(PRESSED_RAIL_BUTTON_SELECTOR)).find(function(element) { return element !== button; });
        return pressed ? pressed.id || pressed.getAttribute('aria-label') : null;
    }

    function layout() {
        var rail = document.querySelector(RAIL_SELECTOR);
        if (!rail) return;
        var bounds = rail.getBoundingClientRect();
        view.style.left = bounds.right + 'px';
        view.style.top = bounds.top + 'px';
    }

    function place() {
        if (!document.getElementById(STYLE_ID)) {
            var style = document.createElement('style');
            style.id = STYLE_ID;
            style.textContent = STYLES;
            (document.head || document.documentElement).append(style);
        }
        var end = document.querySelector(RAIL_END_SELECTOR);
        var moreApps = document.querySelector(MORE_APPS_SELECTOR);
        var anchor = end && moreApps ? Array.from(end.children).find(function(child) { return child.contains(moreApps); }) : null;
        if (anchor && anchor.nextElementSibling !== item) anchor.after(item);
        else if (!anchor && end && item.parentNode !== end) end.append(item);
        if (!view.isConnected) document.body.append(view);
        layout();
    }

    function windowTitle() {
        var unread = TEAMS_UNREAD_PREFIX.exec(teamsTitle);
        return (unread ? unread[0] : '') + (chatTitle || LABEL) + TEAMS_TITLE_SUFFIX;
    }

    function showTitle() {
        shownTitle = opened ? windowTitle() : null;
        document.title = shownTitle || teamsTitle;
    }

    function followTeamsTitle() {
        if (shownTitle === null || document.title === shownTitle) return;
        teamsTitle = document.title;
        showTitle();
    }

    function showBadge(label, content, uncounted) {
        button.title = label;
        button.setAttribute('aria-label', label);
        badge.textContent = content;
        if (uncounted) badge.setAttribute(UNCOUNTED_ATTRIBUTE, '');
        else badge.removeAttribute(UNCOUNTED_ATTRIBUTE);
        if (content || uncounted) badge.removeAttribute('hidden');
        else badge.setAttribute('hidden', '');
    }

    function showUnread(count) {
        if (count > 0) showBadge(LABEL + ' (' + count + ' unread)', count > MAX_BADGE_COUNT ? MAX_BADGE_COUNT + '+' : String(count), false);
        else showBadge(LABEL, '', false);
    }

    function update(state) {
        if (state.uncounted === true) showBadge(UNCOUNTED_LABEL, '', true);
        else if (typeof state.unread === 'number') showUnread(state.unread);
        if (typeof state.title === 'string' && state.title) chatTitle = state.title;
        if (opened) showTitle();
    }

    function setOpen(open) {
        var wasOpen = Boolean(opened);
        if (open && !wasOpen) teamsTitle = document.title;
        opened = open ? {pressed: pressedRailButton(), conversation: displayedConversationId()} : null;
        button.setAttribute('aria-pressed', String(open));
        if (open !== wasOpen) request({shown: open});
        if (open || wasOpen) showTitle();
        if (!open) {
            document.body.removeAttribute(OPEN_ATTRIBUTE);
            return;
        }
        place();
        document.body.setAttribute(OPEN_ATTRIBUTE, '');
        frame.focus();
    }

    function request(message) {
        if (typeof window[REQUEST_BINDING] === 'function') window[REQUEST_BINDING](JSON.stringify(message));
    }

    function showConversation(conversation) {
        window.focus();
        setOpen(true);
        if (conversation) request({conversation: conversation});
    }

    function notify(message) {
        if (message.conversation && opened && document.hasFocus()) return;
        var lines = message.title.split(LINE_BREAKS);
        var options = {
            body: lines.slice(1).concat(message.body ? [message.body] : []).join('\n'),
            silent: true,
            type: SILENT_NOTIFICATION_TYPE,
        };
        if (message.icon) options.icon = message.icon;
        if (message.tag) {
            options.tag = NOTIFICATION_TAG_PREFIX + message.tag;
            options.renotify = true;
        }
        var notification = new Notification(lines[0], options);
        notifications[message.id] = notification;
        notification.onclick = function() { showConversation(message.conversation); };
        notification.onclose = function() {
            if (notifications[message.id] === notification) delete notifications[message.id];
        };
    }

    function closeNotification(id) {
        var notification = notifications[id];
        if (!notification) return;
        delete notifications[id];
        if (typeof notification.close === 'function') notification.close();
    }

    function changed(current, recorded) {
        return current !== null && current !== recorded;
    }

    function check() {
        place();
        if (opened && (changed(pressedRailButton(), opened.pressed) || changed(displayedConversationId(), opened.conversation))) setOpen(false);
    }

    function closeForRailButton(event) {
        var target = event.target;
        if (!opened || !target || typeof target.closest !== 'function') return;
        if (target.closest(RAIL_BUTTON_SELECTOR) && !target.closest('#' + BUTTON_ID)) setOpen(false);
    }

    function uninstall() {
        if (opened) setOpen(false);
        Object.keys(notifications).forEach(closeNotification);
        titleObserver.disconnect();
        clearInterval(checkTimer);
        document.removeEventListener('click', closeForRailButton, true);
        window.removeEventListener('resize', layout);
        item.remove();
        view.remove();
        var style = document.getElementById(STYLE_ID);
        if (style) style.remove();
        delete window.__teamsNgChat;
    }

    button.addEventListener('click', function(event) {
        event.stopPropagation();
        setOpen(!opened);
    });
    document.addEventListener('click', closeForRailButton, true);
    window.addEventListener('resize', layout);
    var titleObserver = new MutationObserver(followTeamsTitle);
    titleObserver.observe(document.head || document.documentElement, {subtree: true, childList: true, characterData: true});
    var checkTimer = setInterval(check, CHECK_MS);
    place();
    request({shown: false});
    window.__teamsNgChat = {
        open: function() { setOpen(true); },
        close: function() { setOpen(false); },
        isOpen: function() { return Boolean(opened); },
        ownsFrame: function(element) { return element === frame; },
        loadError: showLoadError,
        windowOpened: windowOpened,
        update: update,
        notify: notify,
        closeNotification: closeNotification,
        uninstall: uninstall,
    };
})();
