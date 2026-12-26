export function gestures(stage, image, turn, onTap) {
    const pointers = new Map();
    let scale = 1, x = 0, y = 0, start, previous, tap = 0;
    const paint = () => {
        const clamp = (value, edge) => Math.max(-edge, Math.min(edge, value));
        const width = stage.clientWidth, height = stage.clientHeight;
        const fit = image.naturalWidth ? Math.min(width / image.naturalWidth, height / image.naturalHeight) : 0;
        x = clamp(x, Math.max(0, (image.naturalWidth * fit * scale - width) / 2));
        y = clamp(y, Math.max(0, (image.naturalHeight * fit * scale - height) / 2));
        image.style.transform = 'translate(' + x + 'px,' + y + 'px) scale(' + scale + ')';
        stage.style.cursor = scale > 1 ? 'grab' : '';
    };
    const reset = () => { scale = 1; x = y = tap = 0; paint(); };
    function zoom(factor, point) {
        const rect = stage.getBoundingClientRect();
        const next = Math.max(1, Math.min(10, scale * factor));
        x += (point.clientX - rect.left - rect.width / 2 - x) * (1 - next / scale);
        y += (point.clientY - rect.top - rect.height / 2 - y) * (1 - next / scale);
        scale = next;
        paint();
    }
    stage.onwheel = event => {
        event.preventDefault();
        zoom(Math.exp(-event.deltaY / 520), event);
    };
    stage.onpointerdown = event => {
        stage.setPointerCapture(event.pointerId);
        pointers.set(event.pointerId, event);
        start = pointers.size === 1 ? event : null;
        previous = undefined;
    };
    stage.onpointermove = event => {
        const last = pointers.get(event.pointerId);
        if (!last) return;
        pointers.set(event.pointerId, event);
        if (pointers.size === 2) {
            const [a, b] = pointers.values();
            const distance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
            if (previous) zoom(distance / previous, { clientX: (a.clientX + b.clientX) / 2, clientY: (a.clientY + b.clientY) / 2 });
            previous = distance;
        } else if (scale > 1) {
            x += event.clientX - last.clientX;
            y += event.clientY - last.clientY;
            paint();
        }
    };
    stage.onpointercancel = event => { pointers.delete(event.pointerId); start = null; tap = 0; };
    stage.onpointerup = event => {
        pointers.delete(event.pointerId);
        if (!start || pointers.size) return;
        const dx = event.clientX - start.clientX, dy = event.clientY - start.clientY;
        if (scale === 1 && Math.abs(dx) > Math.max(55, Math.abs(dy))) turn?.(dx < 0 ? 1 : -1);
        if (Math.hypot(dx, dy) < 8) {
            if (Date.now() - tap < 320) {
                if (onTap && scale === 1) zoom(2.5, event);
                else reset();
                tap = 0;
                onTap?.(true);
            } else {
                tap = Date.now();
                onTap?.(false);
            }
        }
        start = null;
    };
    return reset;
}
