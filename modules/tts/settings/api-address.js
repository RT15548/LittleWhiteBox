export function mountApiAddress(officialUrl, onEdit) {
    const field = document.getElementById('api-address-field').content.cloneNode(true);
    const address = field.querySelector('input');
    const reset = field.querySelector('button');
    address.placeholder = officialUrl;
    address.addEventListener('input', onEdit);
    reset.addEventListener('click', () => {
        if (!address.value) return;
        address.value = '';
        onEdit();
        address.focus();
    });
    document.querySelector('[data-api-address]').replaceWith(field);
}
