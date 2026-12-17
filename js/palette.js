.pragma library
// The UI receives role tokens; Panel.qml resolves them against the Dux theme.
// card, raised and muted_border map to surface container roles.
function color(name, alpha) {
    return alpha === undefined || alpha === null ? name : name + "/" + alpha;
}