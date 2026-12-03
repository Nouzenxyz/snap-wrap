export const byId = (id) => document.getElementById(id);
export const slots = {
  front: "Item front",
  back: "Item back",
  "left-side": "Left side",
  "right-side": "Right side",
  accessories: "Accessories",
  receipt: "Receipt",
  waybill: "Clear waybill",
};
export const item = (tag, text, cls) => {
  const e = document.createElement(tag);
  if (text) e.textContent = text;
  if (cls) e.className = cls;
  return e;
};
export function notice(text, bad = false) {
  byId("message").hidden = !text;
  byId("message").className = bad ? "bad" : "";
  byId("message").textContent = text;
}
function openPhoto(src, label) {
  byId("largePhoto").src = src;
  byId("photoTitle").textContent = label;
  byId("photoDialog").showModal();
}
byId("closePhoto").onclick = () => byId("photoDialog").close();
export function thumbnail(src, label) {
  const b = item("button", "", "thumb");
  b.type = "button";
  if (src) {
    const img = item("img");
    img.src = src;
    img.alt = label;
    b.append(img);
    b.title = "View " + label;
    b.onclick = () => openPhoto(src, label);
  } else {
    b.textContent = "+";
    b.disabled = true;
    b.setAttribute("aria-label", "No " + label + " photo");
  }
  return b;
}

export function focusScanner() {
  byId("scan").focus({ preventScroll: true });
}
