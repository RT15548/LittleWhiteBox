export const SELECTION_IMAGE_LABEL = '画此处';

export function mountSelectionImageToggle(container, draw) {
    const document = container.ownerDocument;
    const label = document.createElement('label');
    label.className = 'header-toggle';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = draw.getSelectionDrawEnabled();
    input.addEventListener('change', () => draw.setSelectionDrawEnabled(input.checked));
    const text = document.createElement('span');
    text.textContent = SELECTION_IMAGE_LABEL;
    label.append(input, text);
    container.appendChild(label);
}
