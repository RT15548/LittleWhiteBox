import { MODEL_COPY as C } from '../../../agent-core/models.js';
import { getProviderLabel } from '../../../agent-core/provider-resolution.js';
import {
    buildConnectionFields, buildAddModelActions, buildModelFields, buildServiceFooter, modelServicesStyles,
} from '../../../agent-core/ui/settings-markup.js';
import { chromeIcon } from './chrome-icons.js';
import { SETTINGS_COPY } from './settings-menu.js';

const COPY = {
    back: '返回供应商列表', cancel: '取消编辑', more: '供应商操作', add: '添加', draft: '未保存',
};

export function serviceBrowserMarkup() {
    return `${modelServicesStyles()}
        <header class="xb-assistant-api-popover-header xb-service-header">
            <button type="button" class="xb-assistant-chrome-button" id="xb-assistant-api-close" aria-label="${SETTINGS_COPY.back}">${chromeIcon('collapse')}</button>
            <button type="button" class="xb-assistant-chrome-button" data-back-services aria-label="${COPY.back}" hidden>${chromeIcon('collapse')}</button>
            <button type="button" class="xb-assistant-chrome-button" id="xb-assistant-cancel-model" aria-label="${COPY.cancel}" hidden>${chromeIcon('collapse')}</button>
            <strong data-service-title>${C.services}</strong>
            <strong id="xb-assistant-editor-title" hidden></strong>
            <button type="button" class="xb-assistant-chrome-button" id="xb-assistant-add-service" data-xb-agent-config-action aria-label="${C.addService}" title="${C.addService}">${chromeIcon('plus')}</button>
            <details data-service-more hidden>
                <summary class="xb-assistant-chrome-button" aria-label="${COPY.more}">${chromeIcon('more')}</summary>
                <button type="button" id="xb-assistant-delete-service" data-xb-agent-config-action>${C.deleteService}</button>
            </details>
        </header>
        <div class="xb-assistant-api-popover-body xb-assistant-config" data-service-body>
            <fieldset class="xb-assistant-config-fields xb-model-services" data-xb-agent-config-fields>
                <div data-service-list></div>
                <div class="xb-assistant-config-page" data-services hidden>
                    <div id="xb-assistant-service-overview" class="xb-service-grid">
                        <details id="xb-assistant-connection">
                            <summary><span>${C.connection}</span><span id="xb-assistant-connection-label"></span></summary>
                            <div class="xb-service-grid">${buildConnectionFields()}</div>
                        </details>
                        <div class="xb-model-list-head">
                            <strong id="xb-assistant-model-count"></strong>
                            <button type="button" data-add-options aria-expanded="false" aria-controls="xb-assistant-add-options">${chromeIcon('plus')}${COPY.add}</button>
                        </div>
                        <div id="xb-assistant-add-options" hidden>${buildAddModelActions()}</div>
                        <div id="xb-assistant-service-models"></div>
                    </div>
                    <div id="xb-assistant-model-editor" class="xb-service-grid" hidden>
                        ${buildModelFields({ allowRemoval: true })}
                    </div>
                    ${buildServiceFooter({ inlineErrors: true })}
                </div>
            </fieldset>
        </div>`;
}

function serviceRow(doc, service, dirty) {
    const button = doc.createElement('button');
    button.type = 'button';
    button.dataset.serviceId = service.id;
    const name = doc.createElement('strong');
    name.textContent = service.name || C.newService;
    const info = doc.createElement('small');
    info.textContent = [getProviderLabel(service.provider), C.modelCount(service.models.length), dirty && COPY.draft]
        .filter(Boolean).join(' · ');
    button.append(name, info);
    return button;
}

// The list and its reading position belong to this popover; the shared panel owns the draft.
export function bindServiceBrowser(root, { editService, getDraft, getSaved }) {
    const page = root.querySelector('#xb-assistant-api-popover');
    const get = selector => page.querySelector(selector);
    const field = name => get('#xb-assistant-' + name);
    const body = get('[data-service-body]');
    const list = get('[data-service-list]');
    const back = get('[data-back-services]');
    const more = get('[data-service-more]');
    const add = get('[data-add-options]');
    const actions = field('add-options');
    let selected, current, listTop = 0, serviceTop = 0, modelCount = 0;

    // Read before a shorter view replaces the list and the browser clamps scrollTop.
    function rememberPosition() {
        if (page.closest('[hidden]')) return;
        if (current === 'list') listTop = body.scrollTop;
        if (current === 'service') serviceTop = body.scrollTop;
    }

    function revealActions(show) {
        add.setAttribute('aria-expanded', String(show));
        actions.hidden = !show;
    }
    function sync(draft, services) {
        const { service, previous, editing } = draft;
        if (!services.length || editing) selected = service.id;
        if (selected !== service.id) selected = undefined;
        const overview = !selected;
        const next = overview ? 'list' : editing ? 'model' : 'service';
        const returning = current && (next === 'list' || current === 'model');
        if (next !== current) {
            body.dataset.view = next;
            body.dataset.direction = returning ? 'back' : 'forward';
            more.open = false;
        }
        field('api-close').hidden = !!editing || (!overview && !!services.length);
        back.hidden = overview || !!editing || !services.length;
        field('cancel-model').hidden = !editing;
        field('editor-title').hidden = !editing;
        field('remove-model').hidden = editing !== 'edit';
        field('add-service').hidden = !overview;
        more.hidden = overview || !!editing || !previous;
        const title = get('[data-service-title]');
        title.hidden = !!editing;
        title.textContent = overview ? C.services : previous?.name || C.addService;
        list.hidden = !overview;
        get('[data-services]').hidden = overview;
        if (overview) {
            const items = services.map(item => draft.edited && item.id === service.id ? service : item);
            if (draft.edited && !items.some(item => item.id === service.id)) items.push(service);
            list.replaceChildren(...items.map(item => serviceRow(root.ownerDocument, item, draft.edited && item.id === service.id)));
        }
        add.hidden = !service.models.length;
        if (next !== current || modelCount !== service.models.length) revealActions(add.hidden);
        modelCount = service.models.length;
        if (next !== current) {
            body.scrollTop = overview ? listTop : returning ? serviceTop : 0;
            current = next;
        }
    }
    function refresh() {
        sync(getDraft(), getSaved().services);
    }
    function enter(id) {
        rememberPosition();
        if (id !== getDraft().service.id) {
            const target = getSaved().services.find(item => item.id === id);
            if ((id && !target) || !editService(target)) return;
        }
        selected = getDraft().service.id;
        refresh();
        (id ? back : field('service-name')).focus({ preventScroll: true });
    }
    list.addEventListener('click', event => {
        const button = event.target.closest('[data-service-id]');
        if (button) enter(button.dataset.serviceId);
    });
    field('add-service').addEventListener('click', () => enter());
    back.addEventListener('click', () => {
        const id = selected;
        rememberPosition();
        selected = undefined;
        refresh();
        const row = [...list.children].find(button => button.dataset.serviceId === id);
        (row || field('add-service')).focus({ preventScroll: true });
    });
    add.addEventListener('click', () => revealActions(actions.hidden));
    page.addEventListener('click', event => {
        if (!event.target.closest('[data-service-more] summary')) more.open = false;
    });
    return {
        sync, rememberPosition,
        addButton: () => add.hidden ? field('add-model') : add,
        manage() {
            if (!getDraft().editing && selected && getSaved().services.length) back.click();
        },
    };
}
