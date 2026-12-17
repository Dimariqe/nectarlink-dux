.pragma library
// Plain render-tree builders, mirroring the Noctalia `ui.*` API.
// Every node is { type, props, children }. Nested arrays and null/undefined
// children are dropped so callers can use optional nodes as in Luau.

function node(type, props, children) {
    const list = [];
    for (const child of children || []) {
        if (child !== null && child !== undefined && child !== false)
            list.push(child);
    }
    return { type: type, props: props || {}, children: list };
}

function row(props, children) { return node("row", props, children); }
function column(props, children) { return node("column", props, children); }
function box(props) { return node("box", props, []); }
function spacer(props) { return node("spacer", props, []); }
function label(props) { return node("label", props, []); }
function glyph(props) { return node("glyph", props, []); }
function button(props) { return node("button", props, []); }
function input(props) { return node("input", props, []); }
function select(props) { return node("select", props, []); }
function toggle(props) { return node("toggle", props, []); }
function image(props) { return node("image", props, []); }
function progress(props) { return node("progress", props, []); }