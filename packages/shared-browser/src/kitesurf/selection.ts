export const SELECTED_TEXT = `(() => {
    const field = document.activeElement;
    const isField = field && typeof field.value === "string" && typeof field.selectionStart === "number";
    if (isField && field.type === "password") return "";
    return isField
        ? field.value.slice(field.selectionStart, field.selectionEnd)
        : String(getSelection());
})()`;
