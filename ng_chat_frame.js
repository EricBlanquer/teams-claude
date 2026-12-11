(function watchNgChat() {
    var CHAT_ORIGIN = '__NG_CHAT_ORIGIN__';
    var REPORT_BINDING = '__teamsNgChatReport';
    var WATCHING = '__teamsNgChatWatching';
    var SHOW_CONVERSATION = '__teamsNgChatShowConversation';
    var SET_SHOWN = '__teamsNgChatSetShown';
    var UNREAD_FILTER_SELECTOR = '[data-testid="conversation-list-filter-unread"]';
    var BADGE_SELECTOR = '.mat-badge-content';
    var HIDDEN_BADGE_CLASS = 'mat-badge-hidden';
    var CONVERSATION_SELECTOR = '[data-testid="conversation-list-item"]';
    var CONVERSATION_ID_ATTRIBUTE = 'data-conversation-id';
    var CONVERSATION_TITLE_SELECTOR = '[data-testid="conversation-list-item-title"]';
    var CONVERSATION_BADGE_SELECTOR = '[data-testid="conversation-list-item-badge"]';
    var CONVERSATION_PHOTO_SELECTOR = 'img';
    var DESCRIBED_BY_ATTRIBUTE = 'aria-describedby';
    var MESSAGE_HEADER_SEPARATOR = ' \u2013 ';
    var SENDER_SEPARATOR = ': ';
    var LINE_BREAK = '\n';
    var COUNT = /^\d+$/;
    var CONVERSATION_TAG_PREFIX = 'conversation-';
    var GRANTED = 'granted';
    var CLOSE_EVENT = 'close';
    var VISIBILITY_EVENT = 'visibilitychange';
    var HIDDEN_STATE = 'hidden';
    var LIST_SETTLE_MS = 5000;
    var MAX_ICON_BYTES = 256 * 1024;
    var ICON_TYPE = /^image\/(png|jpeg|gif|webp)$/;
    if (location.origin !== CHAT_ORIGIN || window[WATCHING] || typeof window[REPORT_BINDING] !== 'function') return;
    window[WATCHING] = true;
    var reportBinding = window[REPORT_BINDING];
    var reportedState = null;
    var lastNotification = 0;
    var unreadByConversation = Object.create(null);
    var listShownAt = null;
    var shown = false;
    var visibilityState = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState');
    var hidden = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden');

    function send(report) {
        reportBinding(JSON.stringify(report));
    }

    function text(element) {
        return element ? element.textContent.trim() : '';
    }

    function badgeCount(element) {
        var value = text(element);
        return COUNT.test(value) ? parseInt(value, 10) : NaN;
    }

    function unreadConversations() {
        var filter = document.querySelector(UNREAD_FILTER_SELECTOR);
        if (!filter) return null;
        var badge = filter.querySelector(BADGE_SELECTOR);
        if (!badge || filter.classList.contains(HIDDEN_BADGE_CLASS)) return 0;
        return parseInt(badge.textContent, 10) || 0;
    }

    function unread() {
        var conversations = unreadConversations();
        if (!conversations) return {unread: conversations, uncounted: false};
        var counted = 0;
        var messages = 0;
        Array.prototype.forEach.call(document.querySelectorAll(CONVERSATION_SELECTOR), function(item) {
            var badge = item.querySelector(CONVERSATION_BADGE_SELECTOR);
            if (!badge) return;
            counted += 1;
            messages += badgeCount(badge);
        });
        return counted === conversations && !isNaN(messages) ? {unread: messages, uncounted: false} : {unread: null, uncounted: true};
    }

    function reportState() {
        var count = unread();
        var state = JSON.stringify({kind: 'state', unread: count.unread, uncounted: count.uncounted, title: document.title});
        if (state === reportedState) return;
        reportedState = state;
        reportBinding(state);
    }

    function readIcon(url, done) {
        if (!url) {
            done('');
            return;
        }
        fetch(url).then(function(response) {
            return response.ok ? response.blob() : null;
        }).then(function(blob) {
            if (!blob || !ICON_TYPE.test(blob.type) || blob.size > MAX_ICON_BYTES) {
                done('');
                return;
            }
            var reader = new FileReader();
            reader.onload = function() { done(String(reader.result)); };
            reader.onerror = function() { done(''); };
            reader.readAsDataURL(blob);
        }).catch(function() {
            done('');
        });
    }

    function show(notification, iconUrl) {
        lastNotification += 1;
        var id = lastNotification;
        var closed = false;
        readIcon(iconUrl, function(icon) {
            if (closed) return;
            notification.kind = 'notify';
            notification.id = id;
            notification.icon = icon;
            send(notification);
        });
        return function close() {
            closed = true;
            send({kind: 'close', id: id});
        };
    }

    function TeamsNotification(title, options) {
        var settings = options || {};
        var notification = new EventTarget();
        notification.title = String(title);
        notification.body = String(settings.body || '');
        notification.tag = String(settings.tag || '');
        notification.icon = String(settings.icon || '');
        notification.onclick = null;
        notification.onclose = null;
        notification.onerror = null;
        notification.onshow = null;
        var closeShown = show({title: notification.title, body: notification.body, tag: notification.tag}, notification.icon);
        notification.close = function() {
            closeShown();
            notification.dispatchEvent(new Event(CLOSE_EVENT));
        };
        return notification;
    }
    TeamsNotification.permission = GRANTED;
    TeamsNotification.requestPermission = function(callback) {
        if (typeof callback === 'function') callback(GRANTED);
        return Promise.resolve(GRANTED);
    };
    window.Notification = TeamsNotification;

    function findConversation(id) {
        var items = document.querySelectorAll(CONVERSATION_SELECTOR);
        for (var index = 0; index < items.length; index++) {
            if (items[index].getAttribute(CONVERSATION_ID_ATTRIBUTE) === String(id)) return items[index];
        }
        return null;
    }

    function lastMessage(item) {
        var descriptions = (item.getAttribute(DESCRIBED_BY_ATTRIBUTE) || '').split(' ');
        for (var index = 0; index < descriptions.length; index++) {
            var lines = text(descriptions[index] && document.getElementById(descriptions[index])).split(LINE_BREAK);
            var separator = lines[0].lastIndexOf(MESSAGE_HEADER_SEPARATOR);
            if (separator > 0 && lines.length > 1) return {sender: lines[0].slice(0, separator), text: lines.slice(1).join(LINE_BREAK).trim()};
        }
        return null;
    }

    function notifyMessage(id) {
        var item = findConversation(id);
        var title = item && text(item.querySelector(CONVERSATION_TITLE_SELECTOR));
        if (!title) return;
        var photo = item.querySelector(CONVERSATION_PHOTO_SELECTOR);
        var message = lastMessage(item);
        show({
            title: title,
            body: !message ? '' : message.sender === title ? message.text : message.sender + SENDER_SEPARATOR + message.text,
            tag: CONVERSATION_TAG_PREFIX + id,
            conversation: id,
        }, photo ? photo.src : '');
    }

    function scanConversations() {
        var items = document.querySelectorAll(CONVERSATION_SELECTOR);
        if (!items.length) return;
        if (listShownAt === null) listShownAt = Date.now();
        var settled = Date.now() - listShownAt >= LIST_SETTLE_MS;
        Array.prototype.forEach.call(items, function(item) {
            var id = item.getAttribute(CONVERSATION_ID_ATTRIBUTE);
            if (!id) return;
            var count = badgeCount(item.querySelector(CONVERSATION_BADGE_SELECTOR)) || 0;
            var previous = unreadByConversation[id] || 0;
            unreadByConversation[id] = count;
            if (settled && count > previous) setTimeout(function() { notifyMessage(id); }, 0);
        });
    }

    window[SHOW_CONVERSATION] = function(id) {
        var item = findConversation(id);
        if (item) item.click();
    };

    Object.defineProperty(Document.prototype, 'visibilityState', {
        configurable: true,
        enumerable: true,
        get: function() { return shown ? visibilityState.get.call(this) : HIDDEN_STATE; },
    });
    Object.defineProperty(Document.prototype, 'hidden', {
        configurable: true,
        enumerable: true,
        get: function() { return shown ? hidden.get.call(this) : true; },
    });
    window[SET_SHOWN] = function(value) {
        if (value === shown) return;
        shown = value;
        document.dispatchEvent(new Event(VISIBILITY_EVENT));
    };
    document.dispatchEvent(new Event(VISIBILITY_EVENT));

    function changed() {
        reportState();
        scanConversations();
    }

    new MutationObserver(changed).observe(document, {subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class']});
    send({kind: 'ready'});
    changed();
})();
