import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Tag, Plus } from "lucide-react";
import { getLabels, createLabelApi } from "../api.js";

const PRESET_COLORS = ["#2b82ea", "#1f9d6b", "#dd8a1f", "#d94f4f", "#6e7a7a", "#6228d7"];

const alertSafe = (err) => console.warn("[Etiqueta]", err?.response?.data?.error || err?.message);

export default function LabelPicker({ conversation, onToggleLabel, buttonText }) {
  const [open, setOpen] = useState(false);
  const [allLabels, setAllLabels] = useState([]);
  const [newTitle, setNewTitle] = useState("");
  const [newColor, setNewColor] = useState(PRESET_COLORS[0]);
  const [q, setQ] = useState("");
  const boxRef = useRef(null);
  const menuRef = useRef(null);
  const [pos, setPos] = useState(null);

  // O menu abre "solto" na tela (por cima do painel), para não ficar cortado dentro do perfil do contato
  const place = () => {
    const r = boxRef.current?.getBoundingClientRect();
    if (!r) return;
    const W = 300, H = 380;
    const left = Math.max(8, Math.min(r.right - W, window.innerWidth - W - 8));
    const below = window.innerHeight - r.bottom > H + 12;
    // top/bottom sempre definidos: senão a regra antiga (top: 100%) jogava o menu para fora da tela
    setPos(below ? { left, top: r.bottom + 6, bottom: "auto" } : { left, top: "auto", bottom: Math.max(8, window.innerHeight - r.top + 6) });
  };
  useEffect(() => {
    if (!open) return;
    place();
    const h = () => place();
    window.addEventListener("resize", h);
    window.addEventListener("scroll", h, true);
    return () => { window.removeEventListener("resize", h); window.removeEventListener("scroll", h, true); };
  }, [open]);

  useEffect(() => {
    if (open) { setQ(""); getLabels().then(setAllLabels).catch(console.error); }
  }, [open]);

  useEffect(() => {
    function handleClickOutside(e) {
      if (boxRef.current?.contains(e.target) || menuRef.current?.contains(e.target)) return;
      setOpen(false);
    }
    const onKey = (e) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", handleClickOutside); document.removeEventListener("keydown", onKey); };
  }, []);

  const activeIds = new Set((conversation.labels || []).map((l) => l.id));

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    const name = newTitle.trim();
    // Já existe (mesmo nome, maiúsculas ou minúsculas): só aplica a que existe
    const same = allLabels.find((l) => l.title.toLowerCase() === name.toLowerCase());
    if (same) { setNewTitle(""); if (!activeIds.has(same.id)) onToggleLabel(same, true); return; }
    let label;
    try { label = await createLabelApi(name, newColor); } catch (err) { alertSafe(err); return; }
    setAllLabels((prev) => [...prev, label].sort((a, b) => a.title.localeCompare(b.title)));
    setNewTitle("");
    onToggleLabel(label, true);
  };

  return (
    <div className="label-picker" ref={boxRef}>
      {buttonText ? (
        <button type="button" className={`lp-add-btn ${open ? "on" : ""}`} onClick={() => setOpen((v) => !v)}>
          <Plus size={15} /> {buttonText}
        </button>
      ) : (
        <button className="icon-btn" title="Etiquetas" onClick={() => setOpen((v) => !v)}>
          <Tag size={16} />
        </button>
      )}

      {open && pos && createPortal(
        <div className="label-picker-menu floating" ref={menuRef} style={{ position: "fixed", zIndex: 4000, width: 300, maxHeight: 380, overflowY: "auto", right: "auto", ...pos }}>
          <div className="label-picker-title">Etiquetas</div>
          {allLabels.length > 6 && (
            <input className="lp-search" placeholder="Buscar etiqueta…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
          )}
          <div className="label-picker-list">
            {allLabels.filter((l) => !q || l.title.toLowerCase().includes(q.toLowerCase())).map((label) => (
              <button
                key={label.id}
                className={`label-chip-toggle ${activeIds.has(label.id) ? "active" : ""}`}
                style={{ "--chip-color": label.color }}
                type="button"
                onClick={() => onToggleLabel(label, !activeIds.has(label.id))}
              >
                <span className="label-dot" style={{ background: label.color }} />
                {label.title}
              </button>
            ))}
            {allLabels.length === 0 && (
              <div className="label-picker-empty">Nenhuma etiqueta ainda.</div>
            )}
          </div>

          <form className="label-picker-form" onSubmit={handleCreate}>
            <input
              placeholder="Nova etiqueta..."
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
            />
            <div className="label-color-row">
              {PRESET_COLORS.map((c) => (
                <button
                  type="button"
                  key={c}
                  className={`label-color-dot ${newColor === c ? "selected" : ""}`}
                  style={{ background: c }}
                  onClick={() => setNewColor(c)}
                />
              ))}
              <button type="submit" className="label-add-btn">
                <Plus size={14} />
              </button>
            </div>
          </form>
        </div>,
        document.body
      )}
    </div>
  );
}
