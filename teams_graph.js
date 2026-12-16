(function createTeamsGraph() {
    var GRAPH_URL = 'https://graph.microsoft.com/v1.0';
    var LOGIN_URL = 'https://login.microsoftonline.com/';
    var GRAPH_RESOURCE = {
        name: 'Graph',
        scopes: ['https://graph.microsoft.com/chatmessage.send', 'https://graph.microsoft.com/channelmessage.send'],
        refreshScope: 'https://graph.microsoft.com/.default openid profile offline_access',
        missingScopes: 'The refreshed Graph token cannot send Teams messages',
    };
    var CHAT_SERVICE_RESOURCE = {
        name: 'Teams chat service',
        scopes: ['https://ic3.teams.office.com/teams.accessasuser.all'],
        refreshScope: 'https://ic3.teams.office.com/.default openid profile offline_access',
        missingScopes: 'The refreshed Teams chat service token cannot read conversations',
    };
    var FILES_RESOURCE = {
        name: 'Graph files',
        scopes: ['https://graph.microsoft.com/files.readwrite.all'],
        refreshScope: GRAPH_RESOURCE.refreshScope,
        missingScopes: 'The refreshed Graph token cannot read the attached files',
    };
    var TOKEN_EXPIRY_MARGIN_SECONDS = 120;
    var REGION_DISCOVERY_SUFFIX = '.Discover.DISCOVER-REGION-GTM';
    var ENCRYPTION_COOKIE_PREFIX = 'msal.cache.encryption=';
    var ENCRYPTION_IV_BYTES = 12;
    var CACHE_KEY_SEPARATOR = '|';
    var ENCRYPTED_CREDENTIAL_TYPES = ['accesstoken', 'accesstoken_with_authscheme', 'refreshtoken', 'idtoken'];
    var CONVERSATION_VIEW = 'msnp24Equivalent';
    var MESSAGE_VIEW = 'msnp24Equivalent|supportsMessageProperties';
    var CONVERSATION_PAGE_SIZE = 500;
    var MESSAGE_PAGE_SIZE = 200;
    var DEFAULT_CONVERSATION_LIMIT = 20;
    var DEFAULT_MESSAGE_LIMIT = 30;
    var USER_MESSAGE_TYPE = /^(Text|RichText)(\/|$)/;
    var PLAIN_TEXT_MESSAGE_TYPE = 'Text';
    var GRAPH_BATCH_SIZE = 20;
    var TITLE_MEMBER_LIMIT = 4;
    var ME_URL = '/me?$select=id,displayName';
    var CHANNEL_ID_PATTERN = /@thread\.(tacv2|skype)$/;
    var STREAM_ID_PREFIX = '48:';
    var THREAD_ID_ATTRIBUTE = 'data-track-thread-id';
    var THREAD_TYPE_ATTRIBUTE = 'data-track-thread-type';
    var TERMINAL_PANEL_SELECTOR = '[id$="-terminal-panel"]';
    var PROMPT_CAPTURE = '__teamsAssistantPromptConversation';
    var PROMPT_HANDLER = '__teamsAssistantPromptHandler';
    var DISPLAYED_CONVERSATION = '__teamsAssistantDisplayedConversation';
    var TEAMS_GRAPH_SCRIPT = "__TEAMS_GRAPH_SCRIPT__";
    var MESSAGE_ACTIONS_SELECTOR = '[data-tid="message-actions-container"]';
    var MORE_ACTIONS_SELECTOR = '[data-tid="message-actions-more"]';
    var MENU_SELECTOR = '[role="menu"]';
    var MENU_ITEM_ROLE = 'menuitem';
    var MENU_ITEM_SELECTOR = '[role="' + MENU_ITEM_ROLE + '"]';
    var COPY_LINK_SELECTOR = '[data-tid="message-actions-copy-link"]';
    var MENU_ITEM_ICON_CLASS = 'fui-MenuItem__icon';
    var MENU_ITEM_CONTENT_CLASS = 'fui-MenuItem__content';
    var MENU_CLOSE_KEY = 'Escape';
    var MENU_ACTIVATION_KEYS = ['Enter', ' '];
    var MESSAGE_LINK_TID = 'message-actions-assistant-link';
    var MESSAGE_LINK_OBSERVER = '__teamsAssistantMessageLinkObserver';
    var POPOVER_SURFACE_SUFFIX = '-popover-surface';
    var REACT_FIBER_PREFIX = '__reactFiber$';
    var MESSAGE_ID_PATTERN = /^\d+$/;
    var CONVERSATION_ID_PATTERN = /^(19|48):/;
    var MESSAGE_LINK_LABEL = 'Copier le lien pour Claude';
    var MESSAGE_LINK_COPIED = 'Lien copié';
    var MESSAGE_LINK_FAILED = 'Copie impossible\u00A0: ';
    var MESSAGE_LINK_FEEDBACK_MS = 600;
    var SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
    var ICON_VIEW_BOX = '0 0 20 20';
    var LINK_ICON_PATH = 'M8.5 6.5H6a3.5 3.5 0 0 0 0 7h2.5M11.5 6.5H14a3.5 3.5 0 0 1 0 7h-2.5M7 10h6';
    var COPIED_ICON_PATH = 'M4.5 10.5l3.5 3.5 7.5-8';
    var FAILED_ICON_PATH = 'M6 6l8 8M14 6l-8 8';
    var CHAT_LIST_ROW_SELECTOR = '.fui-TreeItemLayout';
    var CHAT_LIST_PREVIEW_PREFIX = 'message-preview-chat-list-item_';
    var CHAT_LIST_PREVIEW_SELECTOR = '[id^="' + CHAT_LIST_PREVIEW_PREFIX + '"]';
    var CHAT_LIST_TIME_PREFIX = 'time-chat-list-item_';
    var CHAT_LIST_TIME_SELECTOR = '[id^="' + CHAT_LIST_TIME_PREFIX + '"]';
    var THEME_PROVIDER_SELECTOR = '.fui-FluentProvider';
    var FULL_MESSAGE_TYPES = ['Text', 'RichText', 'RichText/Html'];
    var MESSAGE_TOOLTIP_ID = 'teams-assistant-message-tooltip';
    var MESSAGE_TOOLTIP_STATE = '__teamsAssistantMessageTooltip';
    var MESSAGE_TOOLTIP_TITLE = 'Message complet';
    var MESSAGE_TOOLTIP_FAILED = 'Message complet indisponible\u00A0: ';
    var MESSAGE_TOOLTIP_SEPARATOR = ' \u00B7 ';
    var MESSAGE_TOOLTIP_DELETED = 'Message supprim\u00E9';
    var MESSAGE_RUNWAY_SELECTOR = '[data-tid="message-pane-list-runway"]';
    var MESSAGE_ID_ATTRIBUTE = 'data-mid';
    var MESSAGE_BODY_SELECTOR = '[data-tid="chat-pane-message"]';
    var DELETED_MESSAGE_ATTRIBUTE = 'data-teams-assistant-deleted';
    var DELETED_MESSAGES_STATE = '__teamsAssistantDeletedMessages';
    var DELETED_MESSAGES_FORMAT = 2;
    var DELETED_MESSAGES_DELAY_MS = 500;
    var DELETED_MESSAGES_FAILED = 'Deleted messages unavailable: ';
    var DELETED_MESSAGE_INDENT_PX = 60;
    var DELETED_MESSAGE_STYLES = 'img{opacity:.6}';
    var ATTACHED_FILE_PREFIX = '\uD83D\uDCCE ';
    var HISTORY_ATTRIBUTE = 'data-teams-assistant-history';
    var HISTORY_BUTTON_CLASS = 'teams-assistant-history-toggle';
    var HISTORY_LABEL = 'Versions pr\u00E9c\u00E9dentes';
    var HISTORY_VERSION_LABEL = 'Version du ';
    var KEPT_TOGGLE_ID = 'teams-assistant-kept-toggle';
    var KEPT_TOGGLE_SLASH_CLASS = 'teams-assistant-kept-toggle-slash';
    var KEPT_TOGGLE_LABEL = 'Messages supprim\u00E9s et versions pr\u00E9c\u00E9dentes';
    var KEPT_TOGGLE_HIDE = 'Masquer les messages supprim\u00E9s et les versions pr\u00E9c\u00E9dentes';
    var KEPT_TOGGLE_SHOW = 'Afficher les messages supprim\u00E9s et les versions pr\u00E9c\u00E9dentes';
    var KEPT_TOGGLE_ICON = 'M2 10s3-5.5 8-5.5 8 5.5 8 5.5-3 5.5-8 5.5-8-5.5-8-5.5zM12.5 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0z';
    var KEPT_TOGGLE_SLASH = 'M3 3l14 14';
    var KEPT_HIDDEN_KEY = 'teams-assistant-kept-messages-hidden';
    var KEPT_HIDDEN_VALUE = '1';
    var HEADER_TOOLBAR_SELECTOR = '[data-tid="entity-header-toolbar"]';
    var SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
    var THREAD_STYLE_ID = 'teams-assistant-thread-styles';
    var THREAD_STYLES = '.' + HISTORY_BUTTON_CLASS + '{background:none;border:0;border-radius:2px;margin:0;padding:2px 0;' +
        'font:inherit;font-size:12px;color:var(--colorBrandForegroundLink,#7f85f5);cursor:pointer}' +
        '.' + HISTORY_BUTTON_CLASS + ':hover{color:var(--colorBrandForegroundLinkHover,#9299f7);text-decoration:underline}' +
        '.' + HISTORY_BUTTON_CLASS + ':focus-visible{outline:2px solid var(--colorStrokeFocus2,#ffffff);outline-offset:1px}' +
        '.' + HISTORY_BUTTON_CLASS + ':disabled{color:var(--colorNeutralForegroundDisabled,#5c5c5c);cursor:default;text-decoration:none}' +
        '#' + KEPT_TOGGLE_ID + '{display:inline-flex;align-items:center;gap:4px;height:32px;min-width:32px;margin:0 4px 0 0;padding:0 6px;' +
        'background:transparent;border:0;border-radius:var(--borderRadiusMedium,4px);font:inherit;font-size:12px;' +
        'color:var(--colorNeutralForeground2,#d6d6d6);cursor:pointer}' +
        '#' + KEPT_TOGGLE_ID + '[aria-pressed="false"]{color:var(--colorNeutralForeground4,#999999)}' +
        '#' + KEPT_TOGGLE_ID + '[aria-pressed="true"] .' + KEPT_TOGGLE_SLASH_CLASS + '{display:none}' +
        '#' + KEPT_TOGGLE_ID + ':hover{background:var(--colorSubtleBackgroundHover,#3d3d3d);color:var(--colorNeutralForeground2Hover,#ffffff)}' +
        '#' + KEPT_TOGGLE_ID + ':focus-visible{outline:2px solid var(--colorStrokeFocus2,#ffffff);outline-offset:-2px}' +
        '#' + KEPT_TOGGLE_ID + ':disabled{background:transparent;color:var(--colorNeutralForegroundDisabled,#5c5c5c);cursor:default}';
    var TRANSPARENT_COLOR = /^(transparent|rgba\(0, 0, 0, 0\))$/;
    var MESSAGE_TOOLTIP_SHOW_DELAY_MS = 400;
    var MESSAGE_TOOLTIP_HIDE_DELAY_MS = 200;
    var MESSAGE_TOOLTIP_CACHE_SIZE = 100;
    var MESSAGE_TOOLTIP_WIDTH_PX = 440;
    var MESSAGE_TOOLTIP_GAP_PX = 8;
    var MESSAGE_TOOLTIP_HEIGHT_SHARE = 0.6;
    var MESSAGE_TOOLTIP_CLOSE_KEY = 'Escape';
    var MESSAGE_TOOLTIP_TIME_FORMAT = {dateStyle: 'short', timeStyle: 'short'};
    var MESSAGE_TOOLTIP_POLICY = "default-src 'none'; style-src 'unsafe-inline'; " +
        'img-src data: https://statics.teams.cdn.office.net https://teams.public.onecdn.static.microsoft';
    var MESSAGE_TOOLTIP_IMAGE = 'image';
    var EMOJI_ITEM_TYPE = /\/Emoji$/;
    var MENTION_SELECTOR = 'span[itemtype$="/Mention"]';
    var UNSAFE_THEME_VALUE = /[<>{};]/;
    var TOOLTIP_THEME = {
        background: ['--colorNeutralBackground1', '#ffffff'],
        foreground: ['--colorNeutralForeground1', '#242424'],
        secondary: ['--colorNeutralForeground3', '#616161'],
        code: ['--colorNeutralBackground3', '#f5f5f5'],
        stroke: ['--colorNeutralStroke1', '#d1d1d1'],
        brand: ['--colorBrandForeground1', '#5b5fc7'],
        shadow: ['--shadow16', '0 0 2px rgba(0,0,0,0.12), 0 8px 16px rgba(0,0,0,0.14)'],
        radius: ['--borderRadiusMedium', '4px'],
        font: ['--fontFamilyBase', '"Segoe UI",system-ui,sans-serif'],
    };
    var KEPT_DATABASE = 'teams-assistant-kept-messages';
    var KEPT_DATABASE_VERSION = 2;
    var KEPT_STORE = 'messages';
    var KEPT_IMAGE_STORE = 'images';
    var KEPT_IMAGE_KEY = 'url';
    var KEPT_IMAGES_FAILED = 'Kept images unavailable: ';
    var IMAGE_SOURCE = /<img\b[^>]*?\ssrc="([^"]+)"/gi;
    var KEPT_KEY = ['conversationId', 'id'];
    var KEPT_TIME_INDEX = 'keptAt';
    var KEPT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
    var KEPT_FIELDS = ['messagetype', 'content', 'imdisplayname', 'fromDisplayNameInToken', 'composetime', 'originalarrivaltime'];
    var THREAD_SEPARATOR = ';';
    var SELF_CHAT_ID = '48:notes';
    var MISSING_USER_STATUSES = [403, 404];
    var NAME_BOUNDARY = '(?![\\p{L}\\p{N}])';
    var APPROVAL_CODE_BYTES = 6;
    var IMAGE_URL_PATTERN = /^https:\/\/[a-z0-9-]+\.asm\.skype\.com\/v1\/objects\/[\w-]+\/views\/\w+$/;
    var IMAGE_CONTENT_TYPE = /^image\/[\w.+-]+$/;
    var BASE64_CHUNK_SIZE = 0x8000;
    var DRIVE_ID_PATTERN = /^b![\w-]+$/;
    var DRIVE_ITEM_ID_PATTERN = /^[A-Za-z0-9]+$/;
    var SHAREPOINT_URL_PATTERN = /^https:\/\/[a-z0-9-]+\.sharepoint\.com\//i;
    var AUTHOR_ID_PATTERN = /\/contacts\/8:orgid:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
    var FILE_METADATA = '?$select=size,createdBy';
    var FILE_REFERENCE_METADATA = '?$select=id,parentReference';
    var MAX_FILE_BYTES = 20 * 1024 * 1024;
    var CONFIRMATION_DIALOG_ID = 'teams-assistant-send-confirmation';
    var CONFIRMATION_TITLE_ID = CONFIRMATION_DIALOG_ID + '-title';
    var CONFIRMATION_DESTINATION_ID = CONFIRMATION_DIALOG_ID + '-destination';
    var CONFIRMATION_ERROR_ID = CONFIRMATION_DIALOG_ID + '-error';
    var DEFAULT_CONFIRMATION_TIMEOUT_SECONDS = 300;
    var MENTION_TAG = 'at';
    var MENTION_ID_ATTRIBUTE = 'id';
    var EDITABLE_ATTRIBUTE = 'contenteditable';
    var STYLE_ATTRIBUTE = 'style';
    var LINK_ATTRIBUTE = 'href';
    var CONFIRMED = 'confirmed';
    var CANCELLED = 'cancelled';
    var EXPIRED = 'expired';
    var OVERLAY_STYLES = 'position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;' +
        'background:rgba(0,0,0,0.45);';
    var DIALOG_STYLES = 'display:flex;flex-direction:column;gap:12px;box-sizing:border-box;width:min(640px,calc(100vw - 32px));' +
        'max-height:calc(100vh - 32px);padding:20px;border-radius:8px;background:#ffffff;color:#242424;' +
        'box-shadow:0 8px 32px rgba(0,0,0,0.35);font:14px/1.45 "Segoe UI",system-ui,sans-serif;';
    var HEADING_STYLES = 'margin:0;font-size:18px;font-weight:600;color:#242424;';
    var TEXT_STYLES = 'margin:0;color:#242424;overflow-wrap:anywhere;';
    var HINT_STYLES = 'margin:0;color:#616161;font-size:12px;';
    var ERROR_STYLES = 'margin:0;color:#c4314b;font-weight:600;overflow-wrap:anywhere;';
    var FRAME_STYLES = 'width:100%;height:min(320px,45vh);border:1px solid #d1d1d1;border-radius:4px;background:#ffffff;';
    var BUTTON_ROW_STYLES = 'display:flex;justify-content:flex-end;gap:8px;';
    var BUTTON_STYLES = 'padding:6px 16px;border-radius:4px;font:inherit;font-weight:600;cursor:pointer;';
    var CANCEL_BUTTON_STYLES = BUTTON_STYLES + 'border:1px solid #8a8886;background:#ffffff;color:#242424;';
    var SEND_BUTTON_STYLES = BUTTON_STYLES + 'border:1px solid #5b5fc7;background:#5b5fc7;color:#ffffff;';
    var PREVIEW_POLICY = "default-src 'none'; style-src 'unsafe-inline'";
    var PREVIEW_STYLES = 'html{height:100%}' +
        'html:focus-within::after{content:"";position:fixed;inset:0;border:2px solid #5b5fc7;pointer-events:none}' +
        'body{box-sizing:border-box;min-height:100%;margin:0;padding:12px;background:#ffffff;color:#242424;' +
        'font:14px/1.4286 "Segoe UI",system-ui,sans-serif;overflow-wrap:anywhere}body:focus{outline:none}' +
        'p,div,ul,ol,li,table{margin-top:0;margin-bottom:0}ul,ol{padding-left:26px}' +
        'h1,h2,h3{margin-top:3px;margin-bottom:3px}h4{margin-top:1px;margin-bottom:1px}' +
        'h1{font-size:18px;font-weight:300}h2{font-size:14px;font-weight:700}h3{font-size:12px;font-weight:700}' +
        'h4{font-size:12px;font-weight:600}hr{margin-top:10px;margin-bottom:10px}' +
        'table{border-collapse:collapse}td,th{border:1px solid #c8c6c4;padding:4px 8px}' +
        'pre,code,codeblock{font-family:Consolas,"Courier New",monospace}' +
        'pre,codeblock{display:block;white-space:pre-wrap;background:#f5f5f5;margin-top:10px;margin-bottom:10px;padding:4px 14px}' +
        'blockquote{margin-top:7px;margin-bottom:7px;margin-left:0;margin-right:0;padding:7px 0 7px 15px;' +
        'border-left:1px solid #c8c6c4}at{font-weight:600;color:#4f52b2}';

    function storageEntries() {
        var entries = [];
        for (var index = 0; index < localStorage.length; index++) {
            var key = localStorage.key(index);
            try {
                entries.push({key: key, value: JSON.parse(localStorage.getItem(key))});
            } catch (ex) {
                continue;
            }
        }
        return entries;
    }

    function isEncrypted(value) {
        return Boolean(value && value.id && value.nonce && value.data);
    }

    function encryptedCredentialClientId(key) {
        var parts = key.split(CACHE_KEY_SEPARATOR);
        return ENCRYPTED_CREDENTIAL_TYPES.indexOf(parts[3]) !== -1 ? parts[4] || null : null;
    }

    function encryptionCookie() {
        var cookie = String(document.cookie || '').split(';')
            .map(function(part) { return part.trim(); })
            .find(function(part) { return part.indexOf(ENCRYPTION_COOKIE_PREFIX) === 0; });
        if (!cookie) throw new Error('The Teams token cache is encrypted but its key cookie is missing');
        var value = JSON.parse(decodeURIComponent(cookie.slice(ENCRYPTION_COOKIE_PREFIX.length)));
        if (!value.id || !value.key) throw new Error('The Teams token cache key cookie is incomplete');
        return value;
    }

    function base64Bytes(text) {
        var binary = atob(String(text).replace(/-/g, '+').replace(/_/g, '/'));
        return Uint8Array.from(binary, function(character) { return character.charCodeAt(0); });
    }

    async function decryptedCredential(baseKey, entry) {
        var key = await crypto.subtle.deriveKey({
            name: 'HKDF',
            salt: base64Bytes(entry.value.nonce),
            hash: 'SHA-256',
            info: new TextEncoder().encode(encryptedCredentialClientId(entry.key)),
        }, baseKey, {name: 'AES-GCM', length: 256}, false, ['decrypt']);
        try {
            var data = await crypto.subtle.decrypt({name: 'AES-GCM', iv: new Uint8Array(ENCRYPTION_IV_BYTES)}, key, base64Bytes(entry.value.data));
            return JSON.parse(new TextDecoder().decode(data));
        } catch (ex) {
            throw new Error('A Teams token cache entry cannot be decrypted with the key cookie');
        }
    }

    async function cachedValues() {
        var entries = storageEntries();
        var values = entries.filter(function(entry) { return !isEncrypted(entry.value); }).map(function(entry) { return entry.value; });
        var encrypted = entries.filter(function(entry) { return isEncrypted(entry.value) && encryptedCredentialClientId(entry.key); });
        if (!encrypted.length) return values;
        var cookie = encryptionCookie();
        var baseKey = await crypto.subtle.importKey('raw', base64Bytes(cookie.key), 'HKDF', false, ['deriveKey']);
        var current = encrypted.filter(function(entry) { return entry.value.id === cookie.id; });
        return values.concat(await Promise.all(current.map(function(entry) { return decryptedCredential(baseKey, entry); })));
    }

    async function cachedCredentials(type) {
        return (await cachedValues()).filter(function(credential) { return credential && credential.credentialType === type; });
    }

    function hasScopes(scopeList, scopes) {
        var granted = String(scopeList || '').toLowerCase().split(/\s+/);
        return scopes.every(function(scope) { return granted.indexOf(scope) !== -1; });
    }

    async function readJson(response) {
        try {
            return await response.json();
        } catch (ex) {
            return {};
        }
    }

    async function refreshAccessToken(refreshToken, resource) {
        var tenant = String(refreshToken.homeAccountId || '').split('.')[1];
        if (!tenant) throw new Error('The cached Teams refresh token has no tenant');
        var response = await fetch(LOGIN_URL + encodeURIComponent(tenant) + '/oauth2/v2.0/token', {
            method: 'POST',
            body: new URLSearchParams({
                client_id: refreshToken.clientId,
                grant_type: 'refresh_token',
                refresh_token: refreshToken.secret,
                scope: resource.refreshScope,
            }),
        });
        var payload = await readJson(response);
        if (!response.ok || !payload.access_token) {
            throw new Error(resource.name + ' token refresh failed with HTTP ' + response.status +
                (payload.error ? ' ' + payload.error : ''));
        }
        if (!hasScopes(payload.scope, resource.scopes)) throw new Error(resource.missingScopes);
        return payload.access_token;
    }

    function cachedAccounts(credentials) {
        return new Set(credentials.map(function(credential) { return credential.homeAccountId; }));
    }

    async function signedInUserId() {
        var accounts = Array.from(cachedAccounts((await cachedCredentials('AccessToken')).concat(await cachedCredentials('RefreshToken'))));
        return accounts.length === 1 ? String(accounts[0] || '').split('.')[0].toLowerCase() || null : null;
    }

    async function accessToken(resource) {
        var accessTokens = (await cachedCredentials('AccessToken')).filter(function(token) { return hasScopes(token.target, resource.scopes); });
        var refreshTokens = await cachedCredentials('RefreshToken');
        var accounts = cachedAccounts(accessTokens.concat(refreshTokens));
        if (accounts.size > 1) throw new Error('Several Teams accounts are cached, the ' + resource.name + ' identity is ambiguous');
        var now = Date.now() / 1000;
        var validTokens = accessTokens
            .filter(function(token) { return Number(token.expiresOn) - now > TOKEN_EXPIRY_MARGIN_SECONDS; })
            .sort(function(first, second) { return Number(second.expiresOn) - Number(first.expiresOn); });
        if (validTokens.length) return validTokens[0].secret;
        if (refreshTokens.length !== 1) {
            throw new Error('No valid ' + resource.name + ' token is cached and ' + refreshTokens.length + ' Teams refresh tokens were found');
        }
        return refreshAccessToken(refreshTokens[0], resource);
    }

    function chatServiceUrl() {
        var urls = new Set(storageEntries()
            .filter(function(entry) { return entry.key.endsWith(REGION_DISCOVERY_SUFFIX); })
            .map(function(entry) { return entry.value && entry.value.item && entry.value.item.chatServiceAfd; })
            .filter(Boolean));
        if (urls.size !== 1) {
            throw new Error(urls.size ? 'Several Teams chat service regions are cached' : 'The Teams chat service region is not cached');
        }
        return Array.from(urls)[0];
    }

    async function teamsClients() {
        return {
            graph: await accessToken(GRAPH_RESOURCE),
            chat: await accessToken(CHAT_SERVICE_RESOURCE),
            chatService: chatServiceUrl(),
        };
    }

    async function serviceRequest(service, token, method, url, body) {
        var headers = {Authorization: 'Bearer ' + token};
        if (body !== undefined) headers['Content-Type'] = 'application/json';
        var response = await fetch(url, {
            method: method,
            headers: headers,
            body: body === undefined ? undefined : JSON.stringify(body),
        });
        var payload = await readJson(response);
        if (!response.ok) {
            var error = payload.error || {};
            var message = error.message || payload.message;
            var failure = new Error(service + ' ' + method + ' ' + url.split('?')[0] + ' failed with HTTP ' + response.status +
                (error.code ? ' ' + error.code : '') + (message ? ': ' + message : ''));
            failure.status = response.status;
            throw failure;
        }
        return payload;
    }

    function graphRequest(token, method, url, body) {
        return serviceRequest(GRAPH_RESOURCE.name, token, method, url.indexOf(GRAPH_URL) === 0 ? url : GRAPH_URL + url, body);
    }

    function chatServiceRequest(clients, url) {
        var absolute = url.indexOf('/') === 0 ? clients.chatService + url : url;
        if (absolute.indexOf(clients.chatService + '/') !== 0) throw new Error('Unexpected Teams chat service link: ' + url.split('?')[0]);
        return serviceRequest(CHAT_SERVICE_RESOURCE.name, clients.chat, 'GET', absolute);
    }

    async function graphList(token, url) {
        var items = [];
        var next = url;
        while (next) {
            var page = await graphRequest(token, 'GET', next);
            items = items.concat(page.value || []);
            next = page['@odata.nextLink'];
        }
        return items;
    }

    async function graphBatch(token, urls) {
        var unique = Array.from(new Set(urls));
        var responses = new Map();
        for (var start = 0; start < unique.length; start += GRAPH_BATCH_SIZE) {
            var chunk = unique.slice(start, start + GRAPH_BATCH_SIZE);
            var batch = await graphRequest(token, 'POST', '/$batch', {
                requests: chunk.map(function(url, index) { return {id: String(index), method: 'GET', url: url}; }),
            });
            (batch.responses || []).forEach(function(response) { responses.set(chunk[Number(response.id)], response); });
        }
        return responses;
    }

    function batchBody(responses, url) {
        var response = responses.get(url);
        return response && response.status >= 200 && response.status < 300 ? response.body : null;
    }

    function cleanName(name) {
        return String(name || '').replace(/\p{Cf}/gu, '').replace(/\s+/g, ' ').trim();
    }

    function nameTokens(name) {
        return cleanName(name).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[\s,]+/).filter(Boolean);
    }

    function isoTime(value) {
        var time = Date.parse(value);
        return isNaN(time) ? null : new Date(time).toISOString();
    }

    function conversationPath(conversationId) {
        return '/v1/users/ME/conversations/' + encodeURIComponent(conversationId);
    }

    function teamUrl(teamId) {
        return '/teams/' + encodeURIComponent(teamId) + '?$select=displayName';
    }

    function channelUrl(teamId, channelId) {
        return '/teams/' + encodeURIComponent(teamId) + '/channels/' + encodeURIComponent(channelId) + '?$select=displayName';
    }

    function chatMembersUrl(chatId) {
        return '/chats/' + encodeURIComponent(chatId) + '/members';
    }

    function threadProperties(conversation) {
        return conversation.threadProperties || {};
    }

    function titleLookups(conversation) {
        var properties = threadProperties(conversation);
        if (CHANNEL_ID_PATTERN.test(conversation.id)) {
            return properties.groupId ? [teamUrl(properties.groupId), channelUrl(properties.groupId, conversation.id)] : [];
        }
        if (conversation.id === SELF_CHAT_ID || cleanName(properties.topic)) return [];
        return [chatMembersUrl(conversation.id)];
    }

    function memberNames(members, me, lastAuthor) {
        var names = (members.value || [])
            .filter(function(member) { return member.userId !== me.id; })
            .map(function(member) { return cleanName(member.displayName); })
            .filter(Boolean);
        if (!names.length) return lastAuthor || cleanName(me.displayName) || null;
        var shown = names.slice(0, TITLE_MEMBER_LIMIT).join(', ');
        return names.length > TITLE_MEMBER_LIMIT ? shown + ' +' + (names.length - TITLE_MEMBER_LIMIT) : shown;
    }

    function conversationTitle(conversation, responses, me) {
        var properties = threadProperties(conversation);
        if (CHANNEL_ID_PATTERN.test(conversation.id)) {
            var team = properties.groupId ? batchBody(responses, teamUrl(properties.groupId)) : null;
            var channel = properties.groupId ? batchBody(responses, channelUrl(properties.groupId, conversation.id)) : null;
            var names = [team && cleanName(team.displayName), channel ? cleanName(channel.displayName) : cleanName(properties.topic)];
            return names.filter(Boolean).join(' > ') || null;
        }
        if (conversation.id === SELF_CHAT_ID) return cleanName(me.displayName) || null;
        if (cleanName(properties.topic)) return cleanName(properties.topic);
        var members = batchBody(responses, chatMembersUrl(conversation.id));
        var lastAuthor = cleanName((conversation.lastMessage || {}).imdisplayname);
        return members ? memberNames(members, me, lastAuthor === cleanName(me.displayName) ? null : lastAuthor) : null;
    }

    async function conversationTitles(token, conversations) {
        var lookups = conversations.reduce(function(urls, conversation) { return urls.concat(titleLookups(conversation)); }, [ME_URL]);
        var responses = await graphBatch(token, lookups);
        var me = batchBody(responses, ME_URL) || {};
        return new Map(conversations.map(function(conversation) {
            return [conversation.id, conversationTitle(conversation, responses, me)];
        }));
    }

    function describeConversation(conversation, title) {
        var properties = threadProperties(conversation);
        var channel = CHANNEL_ID_PATTERN.test(conversation.id);
        var description = {
            kind: channel ? 'channel' : 'chat',
            conversationId: conversation.id,
            threadType: properties.productThreadType,
            title: title,
        };
        if (channel) description.teamId = properties.groupId;
        return description;
    }

    async function conversationTarget(clients, conversationId) {
        if (!conversationId) throw new Error('A conversation id is required');
        var conversation = await chatServiceRequest(clients, conversationPath(conversationId) + '?view=' + CONVERSATION_VIEW);
        var titles = await conversationTitles(clients.graph, [conversation]);
        var target = describeConversation(conversation, titles.get(conversation.id));
        if (target.kind === 'channel' && !target.teamId) throw new Error('The team of channel ' + conversation.id + ' is unknown');
        target.path = target.kind === 'channel'
            ? '/teams/' + encodeURIComponent(target.teamId) + '/channels/' + encodeURIComponent(target.conversationId)
            : '/chats/' + encodeURIComponent(target.conversationId);
        return target;
    }

    function publicTarget(target) {
        var description = Object.assign({}, target);
        delete description.path;
        return description;
    }

    function lastActivity(conversation) {
        var lastMessage = conversation.lastMessage || {};
        var properties = conversation.properties || {};
        return isoTime(lastMessage.composetime) || isoTime(properties.lastimreceivedtime) || isoTime(threadProperties(conversation).createdat);
    }

    function listedConversation(conversation) {
        return (conversation.id === SELF_CHAT_ID || conversation.id.indexOf(STREAM_ID_PREFIX) !== 0) &&
            threadProperties(conversation).hidden !== 'true';
    }

    function matchesQuery(title, query) {
        var normalized = nameTokens(title).join(' ');
        return query.every(function(token) { return normalized.indexOf(token) !== -1; });
    }

    async function listConversations(request) {
        var limit = Number(request.limit) || DEFAULT_CONVERSATION_LIMIT;
        var query = nameTokens(request.query);
        var clients = await teamsClients();
        var page = await chatServiceRequest(clients, '/v1/users/ME/conversations?view=' + CONVERSATION_VIEW +
            '&pageSize=' + CONVERSATION_PAGE_SIZE + '&startTime=1');
        var conversations = (page.conversations || [])
            .filter(listedConversation)
            .map(function(conversation) { return {conversation: conversation, lastActivity: lastActivity(conversation)}; })
            .sort(function(first, second) { return (second.lastActivity || '').localeCompare(first.lastActivity || ''); });
        if (!query.length) conversations = conversations.slice(0, limit);
        var titles = await conversationTitles(clients.graph, conversations.map(function(entry) { return entry.conversation; }));
        return conversations
            .map(function(entry) {
                var lastMessage = entry.conversation.lastMessage || {};
                return Object.assign(describeConversation(entry.conversation, titles.get(entry.conversation.id)), {
                    lastActivity: entry.lastActivity,
                    lastAuthor: cleanName(lastMessage.imdisplayname) || null,
                });
            })
            .filter(function(conversation) { return !query.length || matchesQuery(conversation.title, query); })
            .slice(0, limit);
    }

    function attachedFiles(files) {
        var list = files;
        if (typeof files === 'string') {
            try {
                list = JSON.parse(files);
            } catch (ex) {
                return [];
            }
        }
        return Array.isArray(list) ? list : [];
    }

    function authorId(message) {
        var match = AUTHOR_ID_PATTERN.exec(String(message.from || ''));
        return match ? match[1].toLowerCase() : null;
    }

    function attachedFileName(file) {
        return file && cleanName(file.fileName || file.title);
    }

    function attachedFile(file, author) {
        var name = attachedFileName(file);
        if (!name) return null;
        var driveId = file.sharepointIds && file.sharepointIds.driveId;
        var itemId = file.fileInfo && file.fileInfo.itemId;
        if (!author) return {name: name};
        if (driveId && itemId) return {name: name, driveId: String(driveId), itemId: String(itemId), authorId: author};
        var shareUrl = file.fileInfo && file.fileInfo.shareUrl;
        return shareUrl ? {name: name, shareUrl: String(shareUrl), authorId: author} : {name: name};
    }

    function storeResult(request) {
        return new Promise(function(resolve, reject) {
            request.onsuccess = function() { resolve(request.result); };
            request.onerror = function() { reject(request.error); };
        });
    }

    function transactionEnd(transaction) {
        return new Promise(function(resolve, reject) {
            transaction.oncomplete = resolve;
            transaction.onabort = function() { reject(transaction.error || new Error('The kept messages transaction was aborted')); };
        });
    }

    function createKeptStore(database, name, keyPath) {
        if (!database.objectStoreNames.contains(name)) database.createObjectStore(name, {keyPath: keyPath}).createIndex(KEPT_TIME_INDEX, KEPT_TIME_INDEX);
    }

    async function keptMessageStore(mode, use, storeName) {
        var name = storeName || KEPT_STORE;
        var opening = indexedDB.open(KEPT_DATABASE, KEPT_DATABASE_VERSION);
        opening.onupgradeneeded = function() {
            createKeptStore(opening.result, KEPT_STORE, KEPT_KEY);
            createKeptStore(opening.result, KEPT_IMAGE_STORE, KEPT_IMAGE_KEY);
        };
        var database = await storeResult(opening);
        try {
            var transaction = database.transaction(name, mode);
            return (await Promise.all([use(transaction.objectStore(name)), transactionEnd(transaction)]))[0];
        } finally {
            database.close();
        }
    }

    function forgetExpired(store, keptAt) {
        var expired = store.index(KEPT_TIME_INDEX).openCursor(IDBKeyRange.upperBound(keptAt - KEPT_RETENTION_MS, true));
        expired.onsuccess = function() {
            var cursor = expired.result;
            if (!cursor) return;
            cursor.delete();
            cursor.continue();
        };
    }

    function hostedImageUrls(records) {
        var urls = records.flatMap(function(record) {
            return Array.from(String(record.content).matchAll(IMAGE_SOURCE), function(match) { return match[1]; });
        });
        return Array.from(new Set(urls.filter(function(url) { return IMAGE_URL_PATTERN.test(url); })));
    }

    async function keepImages(urls, keptAt) {
        var missing = [];
        await keptMessageStore('readwrite', function(store) {
            forgetExpired(store, keptAt);
            urls.forEach(function(url) {
                var request = store.get(url);
                request.onsuccess = function() {
                    if (request.result) store.put(Object.assign(request.result, {keptAt: keptAt}));
                    else missing.push(url);
                };
            });
        }, KEPT_IMAGE_STORE);
        if (!missing.length) return;
        var token = await accessToken(CHAT_SERVICE_RESOURCE);
        var downloads = await Promise.all(missing.map(function(url) { return downloadImage(token, url); }));
        var failed = downloads.filter(function(download) { return download.error; });
        if (failed.length) console.warn(KEPT_IMAGES_FAILED + failed.map(function(download) { return download.error; }).join(', '));
        var images = downloads
            .map(function(download, index) { return download.error ? null : {url: missing[index], contentType: download.contentType, data: download.data, keptAt: keptAt}; })
            .filter(Boolean);
        if (images.length) await keptMessageStore('readwrite', function(store) { images.forEach(function(image) { store.put(image); }); }, KEPT_IMAGE_STORE);
    }

    async function keptImages(urls) {
        var images = await keptMessageStore('readonly', function(store) {
            return Promise.all(urls.map(function(url) { return storeResult(store.get(url)); }));
        }, KEPT_IMAGE_STORE);
        return new Map(images.filter(Boolean).map(function(image) { return [image.url, image]; }));
    }

    async function hostedImages(urls) {
        var kept = await keptImages(urls);
        var token = urls.every(function(url) { return kept.has(url); }) ? null : await accessToken(CHAT_SERVICE_RESOURCE);
        return Promise.all(urls.map(function(url) {
            var image = kept.get(url);
            return image ? {contentType: image.contentType, data: image.data} : downloadImage(token, url);
        }));
    }

    function conversationKey(conversationId) {
        return String(conversationId).split(THREAD_SEPARATOR)[0];
    }

    function messageVersion(message) {
        var edited = Number((message.properties || {}).edittime);
        return {
            version: String(message.version || edited || Date.parse(message.composetime) || 0),
            time: edited ? new Date(edited).toISOString() : isoTime(message.composetime) || isoTime(message.originalarrivaltime),
            messagetype: message.messagetype,
            content: message.content,
        };
    }

    function recordVersions(record) {
        return record.versions || [{
            version: '0',
            time: isoTime(record.composetime) || isoTime(record.originalarrivaltime),
            messagetype: record.messagetype,
            content: record.content,
        }];
    }

    function mergedRecord(existing, incoming) {
        if (!existing) return incoming;
        var versions = recordVersions(existing).concat(recordVersions(incoming))
            .sort(function(first, second) { return Number(first.version) - Number(second.version); })
            .filter(function(version, index, all) { return !index || version.content !== all[index - 1].content; });
        var latest = versions[versions.length - 1];
        return Object.assign({}, existing, incoming, {versions: versions, messagetype: latest.messagetype, content: latest.content});
    }

    function keptRecord(conversationId, message, keptAt) {
        var properties = message.properties || {};
        if (!message.id || !message.content || properties.deletetime || !USER_MESSAGE_TYPE.test(message.messagetype || '')) return null;
        var record = {conversationId: conversationKey(conversationId), id: String(message.id), keptAt: keptAt};
        KEPT_FIELDS.forEach(function(field) {
            if (message[field]) record[field] = message[field];
        });
        var files = attachedFiles(properties.files).map(attachedFileName).filter(Boolean);
        if (files.length) record.files = files;
        record.versions = [messageVersion(message)];
        return record;
    }

    async function keepMessages(entries, waitForImages) {
        var keptAt = Date.now();
        var records = new Map();
        entries.forEach(function(entry) {
            var record = keptRecord(entry.conversationId, entry.message || {}, keptAt);
            if (!record) return;
            var key = record.conversationId + THREAD_SEPARATOR + record.id;
            records.set(key, mergedRecord(records.get(key), record));
        });
        await keptMessageStore('readwrite', function(store) {
            records.forEach(function(record) {
                var request = store.get([record.conversationId, record.id]);
                request.onsuccess = function() { store.put(mergedRecord(request.result, record)); };
            });
            forgetExpired(store, keptAt);
        });
        var images = keepImages(hostedImageUrls(Array.from(records.values())), keptAt).catch(function(ex) { console.warn(KEPT_IMAGES_FAILED + ex.message); });
        if (waitForImages) await images;
        if (records.size && window[DELETED_MESSAGES_STATE]) refreshKeptMessages(window[DELETED_MESSAGES_STATE]);
        return records.size;
    }

    async function storeImages(images) {
        var keptAt = Date.now();
        var valid = images.filter(function(image) {
            return image && IMAGE_URL_PATTERN.test(String(image.url)) && IMAGE_CONTENT_TYPE.test(String(image.contentType)) && typeof image.data === 'string';
        });
        if (valid.length) {
            await keptMessageStore('readwrite', function(store) {
                valid.forEach(function(image) { store.put({url: image.url, contentType: image.contentType, data: image.data, keptAt: keptAt}); });
            }, KEPT_IMAGE_STORE);
        }
        return valid.length;
    }

    async function missingImages(urls) {
        var kept = urls.length ? await keptImages(urls) : new Map();
        return urls.filter(function(url) { return !kept.has(url); });
    }

    async function keptConversation(conversationId) {
        var key = conversationKey(conversationId);
        return keptMessageStore('readonly', function(store) { return storeResult(store.getAll(IDBKeyRange.bound([key], [key, []]))); });
    }

    async function keptMessages(conversationId, ids) {
        var wanted = ids.filter(Boolean).map(String);
        if (!wanted.length) return new Map();
        var records = await keptMessageStore('readonly', function(store) {
            return Promise.all(wanted.map(function(id) { return storeResult(store.get([conversationKey(conversationId), id])); }));
        });
        return new Map(records.filter(Boolean).map(function(record) { return [record.id, record]; }));
    }

    function addContent(summary, message) {
        summary[message.messagetype === PLAIN_TEXT_MESSAGE_TYPE ? 'text' : 'html'] = message.content || '';
    }

    function addHistory(summary, record, content) {
        var history = recordVersions(record)
            .filter(function(version) { return version.content !== content; })
            .map(function(version) {
                var entry = {time: version.time};
                addContent(entry, version);
                return entry;
            });
        if (history.length) summary.history = history;
    }

    function messageSummary(message, me, kept) {
        var properties = message.properties || {};
        var author = authorId(message);
        var summary = {
            id: message.id,
            time: isoTime(message.composetime) || isoTime(message.originalarrivaltime),
            author: cleanName(message.imdisplayname || message.fromDisplayNameInToken) || null,
        };
        if (me && author === me) summary.fromMe = true;
        if (message.rootMessageId && message.rootMessageId !== message.id) summary.replyTo = message.rootMessageId;
        if (cleanName(properties.subject)) summary.subject = cleanName(properties.subject);
        if (properties.deletetime) {
            summary.deleted = true;
            var record = kept.get(String(message.id));
            if (record) addContent(summary, record);
            if (record && record.files) summary.files = record.files.map(function(name) { return {name: name}; });
            if (record) addHistory(summary, record, record.content);
            return summary;
        }
        if (properties.edittime) summary.edited = true;
        addContent(summary, message);
        if (kept.has(String(message.id))) addHistory(summary, kept.get(String(message.id)), message.content);
        var files = attachedFiles(properties.files)
            .map(function(file) { return attachedFile(file, author); })
            .filter(Boolean);
        if (files.length) summary.files = files;
        return summary;
    }

    function creationOrder(first, second) {
        return Number(second.id) - Number(first.id);
    }

    function hasLatestMessages(messages, limit, oldestVersion) {
        return messages.length >= limit && Number(messages.slice().sort(creationOrder)[limit - 1].id) >= oldestVersion;
    }

    async function conversationMessage(clients, conversationId, messageId) {
        try {
            return await chatServiceRequest(clients, conversationPath(conversationId) + '/messages/' + encodeURIComponent(messageId));
        } catch (ex) {
            if (ex.status === 404) throw new Error('Message ' + messageId + ' does not exist in conversation ' + conversationId);
            throw ex;
        }
    }

    async function startingMessages(clients, target, start, messages, limit) {
        var later = messages
            .filter(function(message) { return Number(message.id) > Number(start.id); })
            .sort(creationOrder)
            .reverse()
            .slice(0, limit - 1);
        var reply = target.kind === 'channel' && start.rootMessageId && start.rootMessageId !== start.id;
        var root = reply ? [await conversationMessage(clients, target.conversationId, start.rootMessageId)] : [];
        return root.concat([start], later);
    }

    async function readMessages(request) {
        var limit = Number(request.limit) || DEFAULT_MESSAGE_LIMIT;
        var clients = await teamsClients();
        var target = await conversationTarget(clients, request.conversationId);
        var start = request.messageId ? await conversationMessage(clients, target.conversationId, request.messageId) : null;
        var threadId = start && target.kind === 'channel' ? start.rootMessageId || start.id : request.threadId;
        if (threadId && target.kind !== 'channel') throw new Error('Only channel posts have reply threads');
        var thread = threadId ? target.conversationId + ';messageid=' + threadId : target.conversationId;
        var next = conversationPath(thread) + '/messages?view=' + encodeURIComponent(MESSAGE_VIEW) +
            '&pageSize=' + (start ? MESSAGE_PAGE_SIZE : Math.min(limit, MESSAGE_PAGE_SIZE)) + '&startTime=' + (start ? start.id : 1);
        var me = await signedInUserId();
        var messages = [];
        var oldestVersion = Infinity;
        while (next && (start || !hasLatestMessages(messages, limit, oldestVersion))) {
            var page = await chatServiceRequest(clients, next);
            var received = page.messages || [];
            received.forEach(function(message) { oldestVersion = Math.min(oldestVersion, Number(message.version) || 0); });
            messages = messages.concat(received.filter(function(message) { return USER_MESSAGE_TYPE.test(message.messagetype || ''); }));
            var backward = received.length && page._metadata ? page._metadata.backwardLink : null;
            next = backward && backward !== next ? backward : null;
        }
        var selected = start ? await startingMessages(clients, target, start, messages, limit) : messages.sort(creationOrder).slice(0, limit).reverse();
        await keepMessages(messages.concat(selected).map(function(message) { return {conversationId: target.conversationId, message: message}; }));
        var kept = await keptMessages(target.conversationId, selected
            .filter(function(message) { return (message.properties || {}).deletetime || (message.properties || {}).edittime; })
            .map(function(message) { return message.id; }));
        return Object.assign(publicTarget(target), {
            threadId: threadId || undefined,
            messages: selected.map(function(message) {
                var summary = messageSummary(message, me, kept);
                if (message === start) summary.target = true;
                return summary;
            }),
        });
    }

    function base64(bytes) {
        var binary = '';
        for (var start = 0; start < bytes.length; start += BASE64_CHUNK_SIZE) {
            binary += String.fromCharCode.apply(null, bytes.subarray(start, start + BASE64_CHUNK_SIZE));
        }
        return btoa(binary);
    }

    async function downloadImage(token, url) {
        if (!IMAGE_URL_PATTERN.test(url)) return {error: 'Not a Teams image: ' + url.split('?')[0]};
        try {
            var response = await fetch(url, {headers: {Authorization: 'Bearer ' + token}});
            if (!response.ok) return {error: 'Teams image download failed with HTTP ' + response.status};
            var contentType = String(response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
            if (!IMAGE_CONTENT_TYPE.test(contentType)) return {error: 'Teams image has an unexpected content type: ' + (contentType || 'none')};
            return {contentType: contentType, data: base64(new Uint8Array(await response.arrayBuffer()))};
        } catch (ex) {
            return {error: 'Teams image download failed: ' + (ex && ex.message ? ex.message : String(ex))};
        }
    }

    async function downloadImages(request) {
        var urls = (request.urls || []).map(String);
        return urls.length ? hostedImages(urls) : [];
    }

    function fileTooLarge() {
        return {error: 'Teams file is larger than ' + MAX_FILE_BYTES + ' bytes'};
    }

    async function cappedContent(response) {
        var reader = response.body.getReader();
        var chunks = [];
        var total = 0;
        var chunk = await reader.read();
        while (!chunk.done) {
            total += chunk.value.length;
            if (total > MAX_FILE_BYTES) {
                await reader.cancel();
                return null;
            }
            chunks.push(chunk.value);
            chunk = await reader.read();
        }
        var bytes = new Uint8Array(total);
        chunks.reduce(function(offset, value) {
            bytes.set(value, offset);
            return offset + value.length;
        }, 0);
        return bytes;
    }

    async function downloadFile(token, file) {
        var driveId = String((file && file.driveId) || '');
        var itemId = String((file && file.itemId) || '');
        var author = String((file && file.authorId) || '').toLowerCase();
        var shareUrl = String((file && file.shareUrl) || '');
        if (!author) return {error: 'Not a OneDrive or SharePoint file'};
        try {
            if ((!driveId || !itemId) && SHAREPOINT_URL_PATTERN.test(shareUrl)) {
                var shareId = 'u!' + base64(new TextEncoder().encode(shareUrl)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
                var shared = await graphRequest(token, 'GET', '/shares/' + shareId + '/driveItem' + FILE_REFERENCE_METADATA);
                driveId = String((shared.parentReference && shared.parentReference.driveId) || '');
                itemId = String(shared.id || '');
            }
            if (!DRIVE_ID_PATTERN.test(driveId) || !DRIVE_ITEM_ID_PATTERN.test(itemId)) return {error: 'Not a OneDrive or SharePoint file'};
            var itemUrl = GRAPH_URL + '/drives/' + encodeURIComponent(driveId) + '/items/' + encodeURIComponent(itemId);
            var metadata = await graphRequest(token, 'GET', itemUrl + FILE_METADATA);
            var creator = metadata.createdBy && metadata.createdBy.user && metadata.createdBy.user.id;
            if (String(creator || '').toLowerCase() !== author) return {error: 'Teams file was not created by the author of the message'};
            if (Number(metadata.size) > MAX_FILE_BYTES) return fileTooLarge();
            var response = await fetch(itemUrl + '/content', {headers: {Authorization: 'Bearer ' + token}});
            if (!response.ok) return {error: 'Teams file download failed with HTTP ' + response.status};
            var bytes = await cappedContent(response);
            return bytes ? {data: base64(bytes)} : fileTooLarge();
        } catch (ex) {
            return {error: 'Teams file download failed: ' + (ex && ex.message ? ex.message : String(ex))};
        }
    }

    async function downloadFiles(request) {
        var files = Array.isArray(request.files) ? request.files : [];
        if (!files.length) return [];
        var token = await accessToken(FILES_RESOURCE);
        var downloads = [];
        for (var index = 0; index < files.length; index++) {
            downloads.push(await downloadFile(token, files[index]));
        }
        return downloads;
    }

    function escapeRegExp(text) {
        return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    function escapeHtml(text) {
        return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    function mentionPattern(names) {
        var longestFirst = names.slice().sort(function(first, second) { return second.length - first.length; });
        return new RegExp('@(' + longestFirst.map(escapeRegExp).join('|') + ')' + NAME_BOUNDARY, 'gu');
    }

    function requireMentionPlaceholders(html, names) {
        var found = new Set(Array.from(html.matchAll(mentionPattern(names)), function(match) { return match[1]; }));
        var missing = names.filter(function(name) { return !found.has(name); });
        if (missing.length) {
            throw new Error('The message must contain ' + missing.map(function(name) { return '@' + name; }).join(', ') +
                ' where each mention goes');
        }
    }

    async function conversationMembers(token, target) {
        if (target.conversationId === SELF_CHAT_ID) {
            var me = await graphRequest(token, 'GET', ME_URL);
            return [{userId: me.id, displayName: me.displayName}];
        }
        return graphList(token, target.path + '/members');
    }

    function matchingMember(members, name) {
        var query = nameTokens(name);
        if (!query.length) throw new Error('A mention name is empty');
        var key = query.slice().sort().join(' ');
        var people = members.filter(function(member) { return member.userId; });
        var exact = people.filter(function(member) { return nameTokens(member.displayName).sort().join(' ') === key; });
        var candidates = exact.length ? exact : people.filter(function(member) {
            var tokens = nameTokens(member.displayName);
            return query.every(function(token) { return tokens.indexOf(token) !== -1; });
        });
        if (candidates.length === 1) return candidates[0];
        throw new Error(candidates.length
            ? 'Mention "' + name + '" matches several members: ' + candidates.map(function(member) { return cleanName(member.displayName); }).join(', ')
            : 'Mention "' + name + '" matches no member of the conversation');
    }

    function displayFirstName(displayName) {
        var name = cleanName(displayName);
        var comma = name.indexOf(',');
        return (comma === -1 ? name : name.slice(comma + 1).trim()).split(' ')[0];
    }

    async function firstName(token, member) {
        try {
            var user = await graphRequest(token, 'GET', '/users/' + encodeURIComponent(member.userId) + '?$select=givenName');
            if (cleanName(user.givenName)) return cleanName(user.givenName);
        } catch (ex) {
            if (MISSING_USER_STATUSES.indexOf(ex.status) === -1) throw ex;
        }
        return displayFirstName(member.displayName);
    }

    async function mentionedPeople(token, target, names) {
        var members = await conversationMembers(token, target);
        var people = new Map();
        for (var index = 0; index < names.length; index++) {
            var member = matchingMember(members, names[index]);
            people.set(names[index], {
                userId: member.userId,
                displayName: cleanName(member.displayName),
                tenantId: member.tenantId,
                firstName: await firstName(token, member),
            });
        }
        return people;
    }

    function insertMentions(html, people) {
        var mentions = [];
        var content = html.replace(mentionPattern(Array.from(people.keys())), function(match, name) {
            var person = people.get(name);
            var id = mentions.length;
            mentions.push({
                id: id,
                mentionText: person.firstName,
                mentioned: {user: {
                    '@odata.type': '#microsoft.graph.teamworkUserIdentity',
                    id: person.userId,
                    displayName: person.displayName,
                    userIdentityType: 'aadUser',
                    tenantId: person.tenantId,
                }},
            });
            return '<at id="' + id + '">' + escapeHtml(person.firstName) + '</at>';
        });
        return {content: content, mentions: mentions};
    }

    async function preparedMessage(request) {
        if (!request.conversationId) throw new Error('A conversation id is required');
        if (!request.html) throw new Error('The message is empty');
        var names = Array.from(new Set(request.mentions || []));
        if (names.length) requireMentionPlaceholders(request.html, names);
        var clients = await teamsClients();
        var target = await conversationTarget(clients, request.conversationId);
        if (request.replyTo && target.kind !== 'channel') throw new Error('Replies are only supported in channel posts');
        var people = names.length ? await mentionedPeople(clients.graph, target, names) : new Map();
        var payload = {body: {contentType: 'html', content: request.html}};
        if (people.size) {
            var withMentions = insertMentions(request.html, people);
            payload = {body: {contentType: 'html', content: withMentions.content}, mentions: withMentions.mentions};
        }
        return {token: clients.graph, target: target, replyTo: request.replyTo || null, people: people, payload: payload};
    }

    async function approvalCode(prepared) {
        var signed = JSON.stringify([
            prepared.target.kind, prepared.target.conversationId, prepared.target.teamId || null, prepared.replyTo, prepared.payload,
        ]);
        var digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(signed));
        return Array.from(new Uint8Array(digest).slice(0, APPROVAL_CODE_BYTES), function(byte) {
            return byte.toString(16).padStart(2, '0');
        }).join('');
    }

    function pageElement(tag, styles, text) {
        var node = document.createElement(tag);
        node.style.cssText = styles;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    function previewDocument(html, policy, styles, bodyAttributes) {
        return '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + policy + '">' +
            '<style>' + PREVIEW_STYLES + styles + '</style></head><body' + bodyAttributes + '>' + html + '</body></html>';
    }

    function styleDeclarations(style) {
        return style.split(';')
            .filter(function(declaration) { return declaration.trim(); })
            .map(function(declaration) {
                var colon = declaration.indexOf(':');
                return {
                    name: (colon === -1 ? declaration : declaration.slice(0, colon)).trim().toLowerCase(),
                    value: colon === -1 ? '' : declaration.slice(colon + 1).trim(),
                };
            });
    }

    function removeUnsupportedStyles(root, rules) {
        var unsafeValue = new RegExp(rules.unsafeStyleValue, 'i');
        Array.from(root.querySelectorAll('[' + STYLE_ATTRIBUTE + ']'), function(element) {
            var declarations = styleDeclarations(element.getAttribute(STYLE_ATTRIBUTE));
            var supported = declarations.filter(function(declaration) {
                return rules.styles.indexOf(declaration.name) !== -1 && !unsafeValue.test(declaration.value);
            });
            if (!supported.length) {
                element.removeAttribute(STYLE_ATTRIBUTE);
            } else if (supported.length < declarations.length) {
                element.setAttribute(STYLE_ATTRIBUTE, supported.map(function(declaration) {
                    return declaration.name + ':' + declaration.value;
                }).join(';'));
            }
        });
    }

    function unsupportedMarkup(root, rules, mentionIds) {
        var problems = [];
        Array.from(root.querySelectorAll('*'), function(element) {
            var tag = element.localName;
            var mention = tag === MENTION_TAG;
            if (!mention && rules.tags.indexOf(tag) === -1) {
                problems.push('<' + tag + '>');
                return;
            }
            if (mention && !mentionIds.has(element.getAttribute(MENTION_ID_ATTRIBUTE))) problems.push('mention inconnue');
            var allowed = mention ? [MENTION_ID_ATTRIBUTE] : rules.commonAttributes.concat(rules.tagAttributes[tag] || []);
            Array.from(element.attributes, function(attribute) {
                if (allowed.indexOf(attribute.name) === -1) {
                    problems.push('attribut ' + attribute.name + ' sur <' + tag + '>');
                } else if (attribute.name === LINK_ATTRIBUTE && !rules.linkSchemes.some(function(scheme) {
                    return attribute.value.trim().toLowerCase().indexOf(scheme) === 0;
                })) {
                    problems.push('lien vers ' + attribute.value);
                }
            });
        });
        return Array.from(new Set(problems));
    }

    function editedPayload(body, prepared, rules) {
        removeUnsupportedStyles(body, rules);
        var content = body.cloneNode(true);
        Array.from(content.querySelectorAll(MENTION_TAG), function(mention) { mention.removeAttribute(EDITABLE_ATTRIBUTE); });
        var mentions = prepared.payload.mentions || [];
        var problems = unsupportedMarkup(content, rules, new Set(mentions.map(function(mention) { return String(mention.id); })));
        if (problems.length) throw new Error('Mise en forme non prise en charge par Teams\u00A0: ' + problems.join(', '));
        if (!cleanName(content.textContent)) throw new Error('Le message est vide.');
        var kept = new Set(Array.from(content.querySelectorAll(MENTION_TAG), function(mention) {
            return mention.getAttribute(MENTION_ID_ATTRIBUTE);
        }));
        var payload = {body: {contentType: 'html', content: content.innerHTML}};
        var keptMentions = mentions.filter(function(mention) { return kept.has(String(mention.id)); });
        if (keptMentions.length) payload.mentions = keptMentions;
        return payload;
    }

    function frameDocument(frame, url) {
        var content = frame.contentDocument;
        return content && content.URL === url ? content : null;
    }

    function destinationText(prepared) {
        var destination = prepared.target.title || prepared.target.conversationId;
        return 'Destination\u00A0: ' + destination + (prepared.replyTo ? ', réponse dans un fil' : '');
    }

    function mentionText(people) {
        return 'Mentions\u00A0: ' + Array.from(people.values(), function(person) {
            return person.firstName + ' (' + person.displayName + ')';
        }).join(', ');
    }

    function askConfirmation(prepared, rules, timeoutSeconds) {
        if (document.getElementById(CONFIRMATION_DIALOG_ID)) throw new Error('Another Teams message is waiting for confirmation');
        return new Promise(function(resolve) {
            var previousFocus = document.activeElement;
            var overlay = pageElement('div', OVERLAY_STYLES);
            overlay.id = CONFIRMATION_DIALOG_ID;
            var dialog = pageElement('div', DIALOG_STYLES);
            dialog.setAttribute('role', 'dialog');
            dialog.setAttribute('aria-modal', 'true');
            dialog.setAttribute('aria-labelledby', CONFIRMATION_TITLE_ID);
            dialog.setAttribute('aria-describedby', CONFIRMATION_DESTINATION_ID);
            var heading = pageElement('h2', HEADING_STYLES, 'Envoyer ce message\u00A0?');
            heading.id = CONFIRMATION_TITLE_ID;
            var destination = pageElement('p', TEXT_STYLES, destinationText(prepared));
            destination.id = CONFIRMATION_DESTINATION_ID;
            var preview = pageElement('iframe', FRAME_STYLES);
            preview.setAttribute('sandbox', 'allow-same-origin');
            preview.setAttribute('tabindex', '-1');
            preview.title = 'Message à envoyer, modifiable';
            var previewUrl = URL.createObjectURL(new Blob([
                previewDocument(prepared.payload.body.content, PREVIEW_POLICY, '', ' ' + EDITABLE_ATTRIBUTE + '="true"'),
            ], {type: 'text/html'}));
            var error = pageElement('p', ERROR_STYLES);
            error.id = CONFIRMATION_ERROR_ID;
            error.setAttribute('role', 'alert');
            error.hidden = true;
            var hint = pageElement('p', HINT_STYLES, 'Le message est modifiable avant l\u2019envoi. Sans réponse, l\u2019envoi est annulé dans ' +
                Math.ceil(timeoutSeconds / 60) + '\u00A0min.');
            var cancel = pageElement('button', CANCEL_BUTTON_STYLES, 'Annuler');
            cancel.type = 'button';
            var send = pageElement('button', SEND_BUTTON_STYLES, 'Envoyer');
            send.type = 'button';
            var buttons = pageElement('div', BUTTON_ROW_STYLES);
            buttons.append(cancel, send);
            dialog.append(heading, destination);
            if (prepared.people.size) dialog.append(pageElement('p', TEXT_STYLES, mentionText(prepared.people)));
            dialog.append(preview, error, hint, buttons);
            overlay.append(dialog);
            var finished = false;
            var edited = false;
            var focusOrder = [preview, cancel, send];
            var timer = setTimeout(function() { finish(EXPIRED); }, timeoutSeconds * 1000);
            function finish(decision, payload) {
                if (finished) return;
                finished = true;
                clearTimeout(timer);
                overlay.remove();
                URL.revokeObjectURL(previewUrl);
                if (previousFocus && previousFocus.isConnected && typeof previousFocus.focus === 'function') previousFocus.focus();
                resolve({decision: decision, payload: payload});
            }
            function focusEditor() {
                var editor = frameDocument(preview, previewUrl);
                (editor ? editor.body : preview).focus();
            }
            function handleKey(event) {
                event.stopPropagation();
                if (event.key === 'Escape' && !event.isComposing) {
                    event.preventDefault();
                    finish(CANCELLED);
                } else if (event.key === 'Tab') {
                    event.preventDefault();
                    var next = (focusOrder.indexOf(document.activeElement) + (event.shiftKey ? focusOrder.length - 1 : 1)) % focusOrder.length;
                    if (focusOrder[next] === preview) focusEditor();
                    else focusOrder[next].focus();
                }
            }
            preview.addEventListener('load', function() {
                var editor = frameDocument(preview, previewUrl);
                if (!editor) return;
                Array.from(editor.body.querySelectorAll(MENTION_TAG), function(mention) { mention.setAttribute(EDITABLE_ATTRIBUTE, 'false'); });
                editor.addEventListener('input', function() {
                    edited = true;
                    error.hidden = true;
                    removeUnsupportedStyles(editor.body, rules);
                });
                editor.addEventListener('paste', function(event) {
                    event.preventDefault();
                    editor.execCommand('insertText', false, event.clipboardData.getData('text/plain'));
                });
                editor.addEventListener('drop', function(event) { event.preventDefault(); });
                editor.addEventListener('keydown', handleKey);
            });
            preview.src = previewUrl;
            cancel.addEventListener('click', function() { finish(CANCELLED); });
            send.addEventListener('click', function(event) {
                if (!event.isTrusted) return;
                if (!edited) {
                    finish(CONFIRMED, prepared.payload);
                    return;
                }
                try {
                    var editor = frameDocument(preview, previewUrl);
                    if (!editor) throw new Error('Le message modifié n\u2019est plus disponible.');
                    finish(CONFIRMED, editedPayload(editor.body, prepared, rules));
                } catch (ex) {
                    error.textContent = ex.message;
                    error.hidden = false;
                    focusEditor();
                }
            });
            overlay.addEventListener('keydown', handleKey);
            document.body.append(overlay);
            cancel.focus();
        });
    }

    async function previewMessage(request) {
        var prepared = await preparedMessage(request);
        return Object.assign(publicTarget(prepared.target), {
            replyTo: prepared.replyTo || undefined,
            html: prepared.payload.body.content,
            mentions: Array.from(prepared.people, function(entry) {
                return {mention: entry[0], firstName: entry[1].firstName, displayName: entry[1].displayName};
            }),
            approval: await approvalCode(prepared),
        });
    }

    async function sendMessage(request) {
        if (!request.approval) throw new Error('No approval code: preview the message and get the user approval first');
        if (!request.htmlRules) throw new Error('The message HTML rules are required to edit the message in the confirmation dialog');
        var prepared = await preparedMessage(request);
        if (request.approval !== await approvalCode(prepared)) {
            throw new Error('The message, conversation or mentions differ from the approved preview');
        }
        var timeoutSeconds = Number(request.confirmationTimeoutSeconds) || DEFAULT_CONFIRMATION_TIMEOUT_SECONDS;
        var confirmation = await askConfirmation(prepared, request.htmlRules, timeoutSeconds);
        if (confirmation.decision === CANCELLED) throw new Error('The user cancelled the message in the Teams confirmation dialog');
        if (confirmation.decision === EXPIRED) throw new Error('The Teams confirmation dialog expired after ' + timeoutSeconds + ' s without an answer');
        var path = prepared.target.path + '/messages' + (prepared.replyTo ? '/' + encodeURIComponent(prepared.replyTo) + '/replies' : '');
        var message = await graphRequest(prepared.token, 'POST', path, confirmation.payload);
        return Object.assign(publicTarget(prepared.target), {
            replyTo: prepared.replyTo || undefined,
            editedByUser: confirmation.payload !== prepared.payload || undefined,
            messageId: message.id,
            createdDateTime: message.createdDateTime,
            content: message.body ? message.body.content : undefined,
            mentions: (message.mentions || []).map(function(mention) {
                return {mentionText: mention.mentionText, userId: mention.mentioned && mention.mentioned.user ? mention.mentioned.user.id : undefined};
            }),
        });
    }

    function displayedConversation() {
        var elements = Array.from(document.querySelectorAll('[' + THREAD_ID_ATTRIBUTE + ']'))
            .filter(function(element) { return element.getAttribute(THREAD_ID_ATTRIBUTE); });
        var ids = Array.from(new Set(elements.map(function(element) { return element.getAttribute(THREAD_ID_ATTRIBUTE); })));
        if (!ids.length) throw new Error('No Teams conversation with a compose box is displayed');
        if (ids.length > 1) throw new Error('Several Teams conversations are displayed: ' + ids.join(', '));
        var title = document.querySelector('[data-tid="chat-title"]');
        return {
            kind: CHANNEL_ID_PATTERN.test(ids[0]) ? 'channel' : 'chat',
            conversationId: ids[0],
            threadType: elements[0].getAttribute(THREAD_TYPE_ATTRIBUTE),
            title: title && title.innerText.trim() ? title.innerText.trim().split('\n')[0].trim() : document.title,
        };
    }

    function capturePromptConversation(event) {
        if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
        if (!event.target || typeof event.target.closest !== 'function' || !event.target.closest(TERMINAL_PANEL_SELECTOR)) return;
        var capture = {capturedAt: new Date(Date.now()).toISOString()};
        try {
            capture.conversation = displayedConversation();
        } catch (ex) {
            capture.error = ex.message;
        }
        window[PROMPT_CAPTURE] = capture;
    }

    function installPromptCapture() {
        if (window[PROMPT_HANDLER]) window.removeEventListener('keydown', window[PROMPT_HANDLER], true);
        window[PROMPT_HANDLER] = capturePromptConversation;
        window.addEventListener('keydown', capturePromptConversation, true);
    }

    function requestConversation() {
        var capture = window[PROMPT_CAPTURE];
        if (!capture) return Object.assign({source: 'display'}, displayedConversation());
        if (!capture.conversation) {
            throw new Error('No Teams conversation was identified when the request was submitted at ' + capture.capturedAt + ': ' + capture.error);
        }
        var conversation = Object.assign({source: 'prompt', capturedAt: capture.capturedAt}, capture.conversation);
        try {
            var displayed = displayedConversation();
            if (displayed.conversationId !== conversation.conversationId) {
                conversation.displayedNow = {conversationId: displayed.conversationId, title: displayed.title};
            }
        } catch (ex) {
            conversation.displayedNow = null;
        }
        return conversation;
    }

    async function sessionConversation(conversationId) {
        return Object.assign({source: 'session'}, publicTarget(await conversationTarget(await teamsClients(), conversationId)));
    }

    function shellQuote(value) {
        return "'" + value.replace(/'/g, "'\\''") + "'";
    }

    function reactConversationId(element) {
        var key = Object.keys(element).find(function(name) { return name.indexOf(REACT_FIBER_PREFIX) === 0; });
        for (var fiber = key ? element[key] : null; fiber; fiber = fiber.return) {
            var props = fiber.memoizedProps;
            if (props && typeof props.convId === 'string' && CONVERSATION_ID_PATTERN.test(props.convId)) return props.convId;
        }
        return null;
    }

    function messageReadCommand(surface) {
        var surfaceId = surface ? surface.id : '';
        var messageId = surfaceId.endsWith(POPOVER_SURFACE_SUFFIX) ? surfaceId.slice(0, -POPOVER_SURFACE_SUFFIX.length) : '';
        if (!MESSAGE_ID_PATTERN.test(messageId)) throw new Error('message introuvable');
        var conversationId = reactConversationId(surface) || displayedConversation().conversationId;
        return 'python3 ' + shellQuote(TEAMS_GRAPH_SCRIPT) + ' read ' + shellQuote(conversationId) + ' --message ' + messageId;
    }

    function showLinkState(item, path, label) {
        item.querySelector('path').setAttribute('d', path);
        item.querySelector('.' + MENU_ITEM_CONTENT_CLASS).textContent = label;
        item.title = label;
    }

    function menuMessageActions(menu) {
        var trigger = menu ? document.getElementById(menu.getAttribute('aria-labelledby')) : null;
        return trigger && trigger.matches(MORE_ACTIONS_SELECTOR) ? trigger.closest(MESSAGE_ACTIONS_SELECTOR) : null;
    }

    async function copyMessageLink(event) {
        event.preventDefault();
        event.stopPropagation();
        var item = event.currentTarget;
        try {
            await navigator.clipboard.writeText(messageReadCommand(menuMessageActions(item.closest(MENU_SELECTOR))));
            showLinkState(item, COPIED_ICON_PATH, MESSAGE_LINK_COPIED);
            setTimeout(function() { item.dispatchEvent(new KeyboardEvent('keydown', {key: MENU_CLOSE_KEY, bubbles: true})); }, MESSAGE_LINK_FEEDBACK_MS);
        } catch (ex) {
            showLinkState(item, FAILED_ICON_PATH, MESSAGE_LINK_FAILED + (ex && ex.message ? ex.message : String(ex)));
        }
    }

    function activateMessageLink(event) {
        if (MENU_ACTIVATION_KEYS.includes(event.key)) copyMessageLink(event);
    }

    function templateClass(template, className) {
        var part = template.querySelector('.' + className);
        return part ? part.className : className;
    }

    function messageLinkItem(template) {
        var item = document.createElement('div');
        item.setAttribute('role', MENU_ITEM_ROLE);
        item.setAttribute('tabindex', '0');
        item.className = template.className;
        item.setAttribute('data-tid', MESSAGE_LINK_TID);
        var icon = document.createElement('span');
        icon.className = templateClass(template, MENU_ITEM_ICON_CLASS);
        var svg = document.createElementNS(SVG_NAMESPACE, 'svg');
        svg.setAttribute('width', '1em');
        svg.setAttribute('height', '1em');
        svg.setAttribute('viewBox', ICON_VIEW_BOX);
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        svg.setAttribute('aria-hidden', 'true');
        svg.append(document.createElementNS(SVG_NAMESPACE, 'path'));
        icon.append(svg);
        var content = document.createElement('span');
        content.className = templateClass(template, MENU_ITEM_CONTENT_CLASS);
        item.append(icon, content);
        showLinkState(item, LINK_ICON_PATH, MESSAGE_LINK_LABEL);
        item.addEventListener('click', copyMessageLink);
        item.addEventListener('keydown', activateMessageLink);
        return item;
    }

    function addMessageLinkItems(root) {
        var enclosing = root.closest(MENU_SELECTOR);
        var menus = enclosing ? [enclosing] : Array.from(root.querySelectorAll(MENU_SELECTOR));
        menus.forEach(function(menu) {
            if (!menuMessageActions(menu) || menu.querySelector('[data-tid="' + MESSAGE_LINK_TID + '"]')) return;
            var copyLink = menu.querySelector(COPY_LINK_SELECTOR);
            var template = copyLink || menu.querySelector(MENU_ITEM_SELECTOR);
            if (!template) return;
            var item = messageLinkItem(template);
            if (copyLink) copyLink.after(item);
            else template.before(item);
        });
    }

    function installMessageLinks() {
        if (window[MESSAGE_LINK_OBSERVER]) window[MESSAGE_LINK_OBSERVER].disconnect();
        var observer = new MutationObserver(function(records) {
            records.forEach(function(record) {
                Array.from(record.addedNodes).forEach(function(node) {
                    if (node.nodeType === Node.ELEMENT_NODE) addMessageLinkItems(node);
                });
            });
        });
        observer.observe(document.body, {childList: true, subtree: true});
        window[MESSAGE_LINK_OBSERVER] = observer;
        addMessageLinkItems(document.body);
    }

    function chatListEntry(target) {
        var row = target && typeof target.closest === 'function' ? target.closest(CHAT_LIST_ROW_SELECTOR) : null;
        var preview = row ? row.querySelector(CHAT_LIST_PREVIEW_SELECTOR) : null;
        if (preview) return {row: row, marker: preview, conversationId: preview.id.slice(CHAT_LIST_PREVIEW_PREFIX.length)};
        var time = row ? row.querySelector(CHAT_LIST_TIME_SELECTOR) : null;
        return time ? {row: row, marker: time, conversationId: time.id.slice(CHAT_LIST_TIME_PREFIX.length)} : null;
    }

    async function chatServiceClients() {
        return {chat: await accessToken(CHAT_SERVICE_RESOURCE), chatService: chatServiceUrl()};
    }

    function messagePreview(message, deleted) {
        return {
            deleted: deleted,
            author: cleanName(message.imdisplayname || message.fromDisplayNameInToken) || null,
            time: isoTime(message.composetime) || isoTime(message.originalarrivaltime),
            html: message.messagetype === PLAIN_TEXT_MESSAGE_TYPE ? escapeHtml(message.content).replace(/\n/g, '<br>') : message.content,
        };
    }

    async function fetchLastMessage(conversationId) {
        var clients = await chatServiceClients();
        var conversation = await chatServiceRequest(clients, conversationPath(conversationId) + '?view=' + CONVERSATION_VIEW);
        var last = conversation.lastMessage || {};
        var deleted = !last.content;
        var message = deleted ? (await keptMessages(conversationId, [last.id])).get(String(last.id)) : last;
        if (!message || FULL_MESSAGE_TYPES.indexOf(message.messagetype) === -1 || !message.content) return null;
        if (!deleted) await keepMessages([{conversationId: conversationId, message: message}]);
        return messagePreview(message, deleted);
    }

    function lastMessage(state, entry) {
        var markerText = entry.marker.textContent;
        var cached = state.cache.get(entry.conversationId);
        if (cached && cached.markerText === markerText) return cached.message;
        cached = {markerText: markerText, message: fetchLastMessage(entry.conversationId)};
        state.cache.delete(entry.conversationId);
        state.cache.set(entry.conversationId, cached);
        if (state.cache.size > MESSAGE_TOOLTIP_CACHE_SIZE) state.cache.delete(state.cache.keys().next().value);
        cached.message.catch(function() {
            if (state.cache.get(entry.conversationId) === cached) state.cache.delete(entry.conversationId);
        });
        return cached.message;
    }

    function tooltipTheme(row) {
        var provider = row.closest(THEME_PROVIDER_SELECTOR);
        var style = provider ? getComputedStyle(provider) : null;
        var names = Object.keys(TOOLTIP_THEME);
        var values = names.map(function(name) {
            var value = style ? style.getPropertyValue(TOOLTIP_THEME[name][0]).trim() : '';
            return UNSAFE_THEME_VALUE.test(value) ? '' : value;
        });
        var complete = values.every(Boolean);
        var theme = {};
        names.forEach(function(name, index) { theme[name] = complete ? values[index] : TOOLTIP_THEME[name][1]; });
        return theme;
    }

    function tooltipStyles(theme) {
        return 'position:fixed;z-index:2147483646;box-sizing:border-box;width:' + MESSAGE_TOOLTIP_WIDTH_PX + 'px;' +
            'max-width:calc(100vw - ' + 2 * MESSAGE_TOOLTIP_GAP_PX + 'px);padding:8px 12px;visibility:hidden;' +
            'background:' + theme.background + ';color:' + theme.foreground + ';border:1px solid ' + theme.stroke + ';' +
            'border-radius:' + theme.radius + ';box-shadow:' + theme.shadow + ';font-family:' + theme.font + ';font-size:12px;';
    }

    function tooltipFrameStyles(theme) {
        return 'html{height:auto;scrollbar-color:' + theme.stroke + ' ' + theme.background + '}' +
            'body{min-height:0;padding:0;background:' + theme.background + ';color:' + theme.foreground + ';font-family:' + theme.font + '}' +
            'pre,codeblock{background:' + theme.code + '}td,th{border-color:' + theme.stroke + '}' +
            'blockquote{border-left-color:' + theme.stroke + '}a,' + MENTION_SELECTOR + '{color:' + theme.brand + '}' +
            'a{pointer-events:none}' + MENTION_SELECTOR + '{font-weight:600}img{max-width:100%;height:auto}';
    }

    function tooltipHeader(message) {
        var time = message.time ? new Date(message.time).toLocaleString(undefined, MESSAGE_TOOLTIP_TIME_FORMAT) : null;
        return [message.deleted ? MESSAGE_TOOLTIP_DELETED : null, message.author, time].filter(Boolean).join(MESSAGE_TOOLTIP_SEPARATOR);
    }

    function hostedImage(image) {
        return IMAGE_URL_PATTERN.test(image.getAttribute('src') || '');
    }

    function replaceImage(content, image) {
        var alt = image.getAttribute('alt') || MESSAGE_TOOLTIP_IMAGE;
        image.replaceWith(content.createTextNode(EMOJI_ITEM_TYPE.test(image.getAttribute('itemtype') || '') ? alt : '[' + alt + ']'));
    }

    function replaceMissingImages(content) {
        Array.from(content.images).forEach(function(image) {
            if (!image.naturalWidth && !hostedImage(image)) replaceImage(content, image);
        });
    }

    async function showHostedImages(content, images, resized) {
        var downloads = null;
        try {
            downloads = await hostedImages(images.map(function(image) { return image.getAttribute('src'); }));
        } catch (ex) {
            downloads = images.map(function() { return {error: ex.message}; });
        }
        images.forEach(function(image, index) {
            var download = downloads[index];
            if (download.error) {
                replaceImage(content, image);
                resized();
                return;
            }
            image.addEventListener('load', resized);
            image.addEventListener('error', function() {
                replaceImage(content, image);
                resized();
            });
            image.src = 'data:' + download.contentType + ';base64,' + download.data;
        });
    }

    function messageFrame(html, theme, styles, title, loaded) {
        var frame = pageElement('iframe', 'display:block;width:100%;height:0;border:0;background:' + theme.background + ';');
        frame.setAttribute('sandbox', 'allow-same-origin');
        frame.setAttribute('tabindex', '-1');
        frame.title = title;
        var url = URL.createObjectURL(new Blob([
            previewDocument(html, MESSAGE_TOOLTIP_POLICY, tooltipFrameStyles(theme) + styles, ''),
        ], {type: 'text/html'}));
        frame.addEventListener('load', function() {
            var content = frameDocument(frame, url);
            if (!content) return;
            replaceMissingImages(content);
            loaded(frame, content);
            var hosted = Array.from(content.images).filter(hostedImage);
            if (hosted.length) showHostedImages(content, hosted, function() { loaded(frame, content); });
        });
        frame.src = url;
        return {frame: frame, url: url};
    }

    function revealMessageTooltip(tooltip, row) {
        var rect = row.getBoundingClientRect();
        var gap = MESSAGE_TOOLTIP_GAP_PX;
        tooltip.style.left = Math.max(gap, Math.min(rect.right + gap, window.innerWidth - tooltip.offsetWidth - gap)) + 'px';
        tooltip.style.top = Math.max(gap, Math.min(rect.top, window.innerHeight - tooltip.offsetHeight - gap)) + 'px';
        tooltip.style.visibility = 'visible';
    }

    function renderMessageTooltip(state, entry, message) {
        var theme = tooltipTheme(entry.row);
        var tooltip = pageElement('div', tooltipStyles(theme));
        tooltip.id = MESSAGE_TOOLTIP_ID;
        tooltip.setAttribute('role', 'tooltip');
        state.tooltip = tooltip;
        state.shown = entry;
        document.body.append(tooltip);
        if (message.error) {
            tooltip.append(pageElement('p', 'margin:0;', MESSAGE_TOOLTIP_FAILED + message.error));
            revealMessageTooltip(tooltip, entry.row);
            return;
        }
        var header = tooltipHeader(message);
        if (header) tooltip.append(pageElement('p', 'margin:0 0 6px;color:' + theme.secondary + ';', header));
        var shown = messageFrame(message.html, theme, '', MESSAGE_TOOLTIP_TITLE, function(frame, content) {
            if (state.tooltip !== tooltip) return;
            frame.style.height = Math.min(content.documentElement.scrollHeight, Math.floor(window.innerHeight * MESSAGE_TOOLTIP_HEIGHT_SHARE)) + 'px';
            revealMessageTooltip(tooltip, entry.row);
        });
        state.url = shown.url;
        tooltip.append(shown.frame);
    }

    function hideMessageTooltip(state) {
        clearTimeout(state.hideTimer);
        if (state.tooltip) state.tooltip.remove();
        if (state.url) URL.revokeObjectURL(state.url);
        state.tooltip = state.shown = state.url = state.hideTimer = null;
    }

    function keepMessageTooltip(state) {
        clearTimeout(state.hideTimer);
        state.hideTimer = null;
    }

    function scheduleTooltipHide(state) {
        if (state.tooltip && !state.hideTimer) {
            state.hideTimer = setTimeout(function() { hideMessageTooltip(state); }, MESSAGE_TOOLTIP_HIDE_DELAY_MS);
        }
    }

    function cancelPendingTooltip(state) {
        clearTimeout(state.showTimer);
        state.showTimer = state.pending = null;
    }

    function dismissMessageTooltip(state, row) {
        state.dismissed = row;
        cancelPendingTooltip(state);
        hideMessageTooltip(state);
    }

    async function showMessageTooltip(state, entry) {
        state.showTimer = null;
        var message;
        try {
            message = await lastMessage(state, entry);
        } catch (ex) {
            message = {error: ex && ex.message ? ex.message : String(ex)};
        }
        if (state.pending !== entry) return;
        state.pending = null;
        if (message && entry.row.isConnected) renderMessageTooltip(state, entry, message);
    }

    function followPointer(state, event) {
        if (state.tooltip && state.tooltip.contains(event.target)) {
            keepMessageTooltip(state);
            return;
        }
        var entry = chatListEntry(event.target);
        if (entry && entry.row === state.dismissed) return;
        state.dismissed = null;
        if (entry && state.shown && entry.row === state.shown.row) {
            cancelPendingTooltip(state);
            keepMessageTooltip(state);
            return;
        }
        if (entry && state.pending && entry.row === state.pending.row) return;
        cancelPendingTooltip(state);
        if (!entry) {
            scheduleTooltipHide(state);
            return;
        }
        hideMessageTooltip(state);
        state.pending = entry;
        state.showTimer = setTimeout(function() { showMessageTooltip(state, entry); }, MESSAGE_TOOLTIP_SHOW_DELAY_MS);
    }

    function leavePage(state, event) {
        if (event.relatedTarget) return;
        cancelPendingTooltip(state);
        scheduleTooltipHide(state);
    }

    function pressPointer(state, event) {
        if (state.tooltip && state.tooltip.contains(event.target)) return;
        var entry = chatListEntry(event.target);
        dismissMessageTooltip(state, entry ? entry.row : null);
    }

    function pressKey(state, event) {
        if (event.key !== MESSAGE_TOOLTIP_CLOSE_KEY) return;
        var entry = state.shown || state.pending;
        dismissMessageTooltip(state, entry ? entry.row : null);
    }

    function scrollPage(state, event) {
        var entry = state.shown || state.pending;
        if (entry && event.target && typeof event.target.contains === 'function' && event.target.contains(entry.row)) {
            cancelPendingTooltip(state);
            hideMessageTooltip(state);
        }
    }

    function installMessageTooltips() {
        var state = window[MESSAGE_TOOLTIP_STATE] || {cache: new Map(), handlers: {}};
        Object.keys(state.handlers).forEach(function(type) { window.removeEventListener(type, state.handlers[type], true); });
        state.handlers = {
            mouseover: function(event) { followPointer(state, event); },
            mouseout: function(event) { leavePage(state, event); },
            mousedown: function(event) { pressPointer(state, event); },
            keydown: function(event) { pressKey(state, event); },
            scroll: function(event) { scrollPage(state, event); },
        };
        Object.keys(state.handlers).forEach(function(type) { window.addEventListener(type, state.handlers[type], true); });
        window[MESSAGE_TOOLTIP_STATE] = state;
    }

    function displayedChat() {
        try {
            var conversation = displayedConversation();
            return conversation.kind === 'chat' ? conversation : null;
        } catch (ex) {
            return null;
        }
    }

    function runwayMessageId(child) {
        if (child.hasAttribute(DELETED_MESSAGE_ATTRIBUTE)) return child.getAttribute(DELETED_MESSAGE_ATTRIBUTE);
        var message = child.querySelector('[' + MESSAGE_ID_ATTRIBUTE + ']');
        return message ? message.getAttribute(MESSAGE_ID_ATTRIBUTE) : null;
    }

    function displayedMessages(runway) {
        return Array.from(runway.children)
            .filter(function(child) { return !child.hasAttribute(DELETED_MESSAGE_ATTRIBUTE); })
            .map(function(child) { return {element: child, id: runwayMessageId(child)}; })
            .filter(function(entry) { return entry.id; });
    }

    function neighbourMessageId(element, direction) {
        for (var node = element[direction]; node; node = node[direction]) {
            var id = runwayMessageId(node);
            if (id) return Number(id);
        }
        return null;
    }

    function placedInOrder(block, id) {
        var previous = neighbourMessageId(block, 'previousElementSibling');
        var next = neighbourMessageId(block, 'nextElementSibling');
        return previous !== null && previous < id && (next === null || next > id);
    }

    function sameDay(first, second) {
        return new Date(first).toDateString() === new Date(second).toDateString();
    }

    function precedingMessage(runway, id) {
        return Array.from(runway.children).reduce(function(found, child) {
            var childId = Number(runwayMessageId(child));
            return childId && childId < id && (!found || childId > found.id) ? {element: child, id: childId} : found;
        }, null).element;
    }

    async function deletedRecords(state, conversationId, displayed, kept) {
        var first = Math.min.apply(null, displayed.map(function(entry) { return Number(entry.id); }));
        var shown = new Set(displayed.map(function(entry) { return entry.id; }));
        var key = conversationKey(conversationId) + THREAD_SEPARATOR;
        var missing = kept.filter(function(record) {
            return Number(record.id) > first && !shown.has(record.id);
        });
        var unknown = missing.filter(function(record) { return !state.deleted.has(key + record.id); });
        if (unknown.length) {
            var clients = await chatServiceClients();
            var messages = await Promise.all(unknown.map(function(record) { return conversationMessage(clients, conversationId, record.id); }));
            messages.forEach(function(message) {
                if ((message.properties || {}).deletetime) state.deleted.add(key + String(message.id));
            });
        }
        return missing
            .filter(function(record) { return state.deleted.has(key + record.id); })
            .sort(function(first, second) { return Number(first.id) - Number(second.id); });
    }

    function paneBackground(element) {
        for (var node = element; node; node = node.parentElement) {
            var color = getComputedStyle(node).backgroundColor;
            if (color && !TRANSPARENT_COLOR.test(color) && !UNSAFE_THEME_VALUE.test(color)) return color;
        }
        return null;
    }

    function deletedMessageLook(runway) {
        var theme = tooltipTheme(runway);
        var body = runway.querySelector(MESSAGE_BODY_SELECTOR);
        var rect = body ? body.getBoundingClientRect() : null;
        return {
            theme: Object.assign({}, theme, {background: paneBackground(runway) || theme.background, foreground: theme.secondary}),
            indent: rect && rect.width ? Math.round(rect.left - runway.getBoundingClientRect().left) : DELETED_MESSAGE_INDENT_PX,
        };
    }

    function fitFrame(frame, content) {
        frame.style.height = content.documentElement.scrollHeight + 'px';
    }

    function fitFrames(container) {
        Array.from(container.querySelectorAll('iframe')).forEach(function(frame) {
            var content = frameDocument(frame, frame.src);
            if (content) fitFrame(frame, content);
        });
    }

    function greyedMessage(header, preview, look, urls) {
        var container = pageElement('div', '');
        container.append(pageElement('p', 'margin:0 0 2px;font-size:12px;font-style:italic;color:' + look.theme.secondary + ';', header));
        var shown = messageFrame(preview.html, look.theme, DELETED_MESSAGE_STYLES, header, fitFrame);
        urls.push(shown.url);
        container.append(shown.frame);
        return container;
    }

    function installThreadStyles() {
        var style = document.getElementById(THREAD_STYLE_ID);
        if (!style) {
            style = document.createElement('style');
            style.id = THREAD_STYLE_ID;
            document.head.append(style);
        }
        if (style.textContent !== THREAD_STYLES) style.textContent = THREAD_STYLES;
    }

    function historyToggle(previous, look, urls) {
        installThreadStyles();
        var container = pageElement('div', 'padding:2px 0 0;');
        var button = pageElement('button', '', HISTORY_LABEL + ' (' + previous.length + ')');
        button.type = 'button';
        button.className = HISTORY_BUTTON_CLASS;
        button.setAttribute('aria-expanded', 'false');
        var list = pageElement('div', 'padding:2px 0 0;');
        list.hidden = true;
        button.addEventListener('click', function() {
            var expanded = button.getAttribute('aria-expanded') !== 'true';
            button.setAttribute('aria-expanded', String(expanded));
            list.hidden = !expanded;
            if (!expanded || list.children.length) return;
            previous.slice().reverse().forEach(function(version) {
                var time = version.time ? new Date(version.time).toLocaleString(undefined, MESSAGE_TOOLTIP_TIME_FORMAT) : '';
                list.append(greyedMessage(HISTORY_VERSION_LABEL + time, messagePreview(version, false), look, urls));
            });
        });
        container.append(button, list);
        return container;
    }

    function previousVersions(record) {
        return recordVersions(record).slice(0, -1);
    }

    function deletedMessageBlock(record, look) {
        var urls = [];
        var block = pageElement('div', 'padding:2px 24px 6px ' + look.indent + 'px;');
        block.setAttribute(DELETED_MESSAGE_ATTRIBUTE, record.id);
        var preview = messagePreview(record, true);
        block.append(greyedMessage(tooltipHeader(preview), preview, look, urls));
        (record.files || []).forEach(function(name) {
            block.append(pageElement('p', 'margin:2px 0 0;font-size:12px;color:' + look.theme.secondary + ';', ATTACHED_FILE_PREFIX + name));
        });
        var previous = previousVersions(record);
        if (previous.length) block.append(historyToggle(previous, look, urls));
        return {block: block, urls: urls};
    }

    function historyBlock(record, look) {
        var urls = [];
        var block = pageElement('div', 'padding:0 24px 6px ' + look.indent + 'px;');
        block.setAttribute(HISTORY_ATTRIBUTE, record.id + THREAD_SEPARATOR + record.versions.length);
        block.append(historyToggle(previousVersions(record), look, urls));
        return {block: block, urls: urls};
    }

    function dropBlock(blocks, id) {
        var entry = blocks.get(id);
        entry.block.remove();
        entry.urls.forEach(function(url) { URL.revokeObjectURL(url); });
        blocks.delete(id);
    }

    function dropDeletedMessage(state, id) {
        dropBlock(state.blocks, id);
    }

    function placeHistory(state, runway, displayed, records) {
        var wanted = new Map(records.map(function(record) { return [record.id, record]; }));
        var elements = new Map(displayed.map(function(entry) { return [entry.id, entry.element]; }));
        Array.from(state.histories.keys()).forEach(function(id) {
            var entry = state.histories.get(id);
            var record = wanted.get(id);
            var current = record && entry.block.getAttribute(HISTORY_ATTRIBUTE) === id + THREAD_SEPARATOR + record.versions.length;
            if (!current || !runway.contains(entry.block) || entry.block.previousElementSibling !== elements.get(id)) dropBlock(state.histories, id);
        });
        var look = null;
        records.forEach(function(record) {
            if (state.histories.has(record.id)) return;
            look = look || deletedMessageLook(runway);
            var entry = historyBlock(record, look);
            entry.block.hidden = state.hidden;
            state.histories.set(record.id, entry);
            elements.get(record.id).after(entry.block);
        });
    }

    function placeDeletedMessages(state, runway, records) {
        var wanted = new Set(records.map(function(record) { return record.id; }));
        Array.from(state.blocks.keys()).forEach(function(id) {
            if (!wanted.has(id) || !runway.contains(state.blocks.get(id).block)) dropDeletedMessage(state, id);
        });
        var look = null;
        records.forEach(function(record) {
            var id = Number(record.id);
            if (state.blocks.has(record.id)) {
                if (placedInOrder(state.blocks.get(record.id).block, id)) return;
                dropDeletedMessage(state, record.id);
            }
            look = look || deletedMessageLook(runway);
            var entry = deletedMessageBlock(record, look);
            entry.block.hidden = state.hidden;
            state.blocks.set(record.id, entry);
            var reference = precedingMessage(runway, id);
            if (reference.nextElementSibling && reference.nextElementSibling.hasAttribute(HISTORY_ATTRIBUTE)) reference = reference.nextElementSibling;
            var following = reference.nextElementSibling;
            while (following && !runwayMessageId(following)) following = following.nextElementSibling;
            if (following && following !== reference.nextElementSibling && sameDay(Number(runwayMessageId(following)), id)) following.before(entry.block);
            else reference.after(entry.block);
        });
    }

    function svgElement(tag, attributes) {
        var node = document.createElementNS(SVG_NAMESPACE, tag);
        Object.keys(attributes).forEach(function(name) { node.setAttribute(name, attributes[name]); });
        return node;
    }

    function keptToggleIcon() {
        var icon = svgElement('svg', {width: '20', height: '20', viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.3', 'stroke-linecap': 'round', 'aria-hidden': 'true'});
        icon.append(svgElement('path', {d: KEPT_TOGGLE_ICON}), svgElement('path', {d: KEPT_TOGGLE_SLASH, class: KEPT_TOGGLE_SLASH_CLASS}));
        return icon;
    }

    function hiddenKeptMessages() {
        return localStorage.getItem(KEPT_HIDDEN_KEY) === KEPT_HIDDEN_VALUE;
    }

    function updateKeptToggle(state) {
        var count = String(state.records.length + state.edited.length);
        state.toggle.setAttribute('aria-label', KEPT_TOGGLE_LABEL + ' (' + count + ')');
        state.toggle.setAttribute('aria-pressed', String(!state.hidden));
        state.toggle.title = state.hidden ? KEPT_TOGGLE_SHOW : KEPT_TOGGLE_HIDE;
        var counter = state.toggle.querySelector('span');
        if (counter.textContent !== count) counter.textContent = count;
    }

    function applyHiddenState(state) {
        [state.blocks, state.histories].forEach(function(blocks) {
            blocks.forEach(function(entry) {
                entry.block.hidden = state.hidden;
                if (!state.hidden) fitFrames(entry.block);
            });
        });
    }

    function keptToggle(state) {
        installThreadStyles();
        var button = pageElement('button', '');
        button.id = KEPT_TOGGLE_ID;
        button.type = 'button';
        button.append(keptToggleIcon(), pageElement('span', ''));
        button.addEventListener('click', function() {
            state.hidden = !state.hidden;
            if (state.hidden) localStorage.setItem(KEPT_HIDDEN_KEY, KEPT_HIDDEN_VALUE);
            else localStorage.removeItem(KEPT_HIDDEN_KEY);
            applyHiddenState(state);
            updateKeptToggle(state);
        });
        return button;
    }

    function dropKeptToggle(state) {
        if (state.toggle) state.toggle.remove();
        state.toggle = null;
    }

    function placeKeptToggle(state) {
        var toolbar = document.querySelector(HEADER_TOOLBAR_SELECTOR);
        if (!toolbar || !state.records.length && !state.edited.length) {
            dropKeptToggle(state);
            return;
        }
        if (!state.toggle || state.toggle.parentElement !== toolbar) {
            dropKeptToggle(state);
            state.toggle = keptToggle(state);
            toolbar.prepend(state.toggle);
        }
        updateKeptToggle(state);
    }

    async function refreshDeletedMessages(state) {
        var runway = document.querySelector(MESSAGE_RUNWAY_SELECTOR);
        var conversation = runway ? displayedChat() : null;
        var displayed = conversation ? displayedMessages(runway) : [];
        if (!displayed.length) {
            state.signature = null;
            state.records = [];
            state.edited = [];
            dropKeptToggle(state);
            Array.from(state.blocks.keys()).forEach(function(id) { dropDeletedMessage(state, id); });
            Array.from(state.histories.keys()).forEach(function(id) { dropBlock(state.histories, id); });
            return;
        }
        var signature = conversation.conversationId + THREAD_SEPARATOR + displayed.map(function(entry) { return entry.id; }).join(THREAD_SEPARATOR);
        if (signature !== state.signature) {
            state.signature = signature;
            state.records = [];
            state.edited = [];
            var kept = await keptConversation(conversation.conversationId);
            var records = await deletedRecords(state, conversation.conversationId, displayed, kept);
            if (state.signature !== signature) return;
            var shown = new Set(displayed.map(function(entry) { return entry.id; }));
            state.records = records;
            state.edited = kept.filter(function(record) { return shown.has(record.id) && previousVersions(record).length; });
        }
        placeDeletedMessages(state, runway, state.records);
        placeHistory(state, runway, displayed, state.edited);
        placeKeptToggle(state);
    }

    function refreshKeptMessages(state) {
        state.signature = null;
        scheduleDeletedMessages(state);
    }

    async function showDeletedMessages(state) {
        if (state.running) {
            state.again = true;
            return;
        }
        state.running = true;
        try {
            await refreshDeletedMessages(state);
        } catch (ex) {
            console.warn(DELETED_MESSAGES_FAILED + ex.message);
        } finally {
            state.running = false;
            if (state.again) {
                state.again = false;
                scheduleDeletedMessages(state);
            }
        }
    }

    function scheduleDeletedMessages(state) {
        if (state.timer) return;
        state.timer = setTimeout(function() {
            state.timer = null;
            showDeletedMessages(state);
        }, DELETED_MESSAGES_DELAY_MS);
    }

    function installDeletedMessages() {
        var state = window[DELETED_MESSAGES_STATE];
        if (state && state.observer) state.observer.disconnect();
        if (state) dropKeptToggle(state);
        if (!state || state.format !== DELETED_MESSAGES_FORMAT) {
            [DELETED_MESSAGE_ATTRIBUTE, HISTORY_ATTRIBUTE].forEach(function(attribute) {
                Array.from(document.querySelectorAll('[' + attribute + ']')).forEach(function(block) { block.remove(); });
            });
            state = {format: DELETED_MESSAGES_FORMAT, deleted: new Set(), blocks: new Map(), histories: new Map(), records: [], edited: [], signature: null};
        }
        state.hidden = hiddenKeptMessages();
        applyHiddenState(state);
        state.observer = new MutationObserver(function() { scheduleDeletedMessages(state); });
        state.observer.observe(document.body, {childList: true, subtree: true});
        window[DELETED_MESSAGES_STATE] = state;
        showDeletedMessages(state);
    }

    window[DISPLAYED_CONVERSATION] = displayedConversation;
    installPromptCapture();
    installMessageLinks();
    installMessageTooltips();
    installDeletedMessages();

    return async function teamsGraph(request) {
        try {
            if (request.action === 'current') {
                return {ok: true, result: request.conversationId ? await sessionConversation(request.conversationId) : requestConversation()};
            }
            if (request.action === 'chats') return {ok: true, result: await listConversations(request)};
            if (request.action === 'read') return {ok: true, result: await readMessages(request)};
            if (request.action === 'keep') return {ok: true, result: {kept: await keepMessages(request.messages || [], true)}};
            if (request.action === 'storeImages') return {ok: true, result: {stored: await storeImages(request.images || [])}};
            if (request.action === 'missingImages') return {ok: true, result: await missingImages((request.urls || []).map(String))};
            if (request.action === 'images') return {ok: true, result: await downloadImages(request)};
            if (request.action === 'files') return {ok: true, result: await downloadFiles(request)};
            if (request.action === 'preview') return {ok: true, result: await previewMessage(request)};
            if (request.action === 'send') return {ok: true, result: await sendMessage(request)};
            throw new Error('Unknown action: ' + request.action);
        } catch (ex) {
            return {ok: false, error: ex && ex.message ? ex.message : String(ex)};
        }
    };
})()
