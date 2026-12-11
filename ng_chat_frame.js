(function watchNgChat() {
    var BINDING = '__teamsNgChatState';
    var WATCHING = '__teamsNgChatWatching';
    var UNREAD_FILTER_SELECTOR = '[data-testid="conversation-list-filter-unread"]';
    var BADGE_SELECTOR = '.mat-badge-content';
    var HIDDEN_BADGE_CLASS = 'mat-badge-hidden';
    if (window[WATCHING] || typeof window[BINDING] !== 'function') return;
    window[WATCHING] = true;
    var reported = null;

    function unread() {
        var filter = document.querySelector(UNREAD_FILTER_SELECTOR);
        if (!filter) return null;
        var badge = filter.querySelector(BADGE_SELECTOR);
        if (!badge || filter.classList.contains(HIDDEN_BADGE_CLASS)) return 0;
        return parseInt(badge.textContent, 10) || 0;
    }

    function report() {
        var state = JSON.stringify({unread: unread(), title: document.title});
        if (state === reported) return;
        reported = state;
        window[BINDING](state);
    }

    new MutationObserver(report).observe(document, {subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class']});
    report();
})();
