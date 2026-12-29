import { createPortal } from "react-dom";

/** Canto inferior direito: todo aviso do sistema entra aqui e empilha, sem um cobrir o outro. */
export function dockEl() {
  let el = document.getElementById("hl-dock");
  if (!el) { el = document.createElement("div"); el.id = "hl-dock"; document.body.appendChild(el); }
  return el;
}
export const Dock = ({ children }) => createPortal(children, dockEl());
