import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { CircleCheck, Flag, X, Star } from "lucide-react";

/**
 * Encerrar atendimento: motivo (obrigatório quando houver motivos), observação e,
 * se a pesquisa estiver ligada, se envia ou não a pesquisa de satisfação.
 */
export default function CloseConversationModal({ conversation, reasons, required, csatOn, onCancel, onConfirm }) {
  const list = (reasons || []).filter((r) => r.active && (!r.departmentIds?.length || r.departmentIds.includes(conversation?.departmentId)));
  const [reasonId, setReasonId] = useState(list.length === 1 ? list[0].id : "");
  const [note, setNote] = useState("");
  const reason = list.find((r) => r.id === reasonId) || null;
  const [csat, setCsat] = useState(true);
  useEffect(() => { if (reason) setCsat(reason.sendCsat !== false); }, [reasonId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);
  const needReason = required && list.length > 0;
  const ok = !needReason || !!reason;
  const showCsat = csatOn && !conversation?.isGroup;
  return createPortal(
    <div className="modal-backdrop" onClick={onCancel}>
      <div className="modal ccm" onClick={(e) => e.stopPropagation()}>
        <div className="ccm-head">
          <span className="ccm-ico"><CircleCheck size={20} /></span>
          <div><h3>Encerrar atendimento</h3><p>{conversation?.name}</p></div>
          <button type="button" className="icon-btn" onClick={onCancel} title="Fechar"><X size={16} /></button>
        </div>
        <div className="ccm-body">
          {list.length > 0 && (
            <div className="ccm-sec">
              <div className="ccm-lbl"><Flag size={13} /> Motivo {needReason && <i>*</i>}</div>
              <select className="ccm-select" value={reasonId} onChange={(e) => setReasonId(e.target.value)} autoFocus>
                <option value="" disabled>Selecione o motivo…</option>
                {list.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
              {reason?.closingMessage && <div className="ccm-hint">Vai junto para o cliente: “{reason.closingMessage.slice(0, 140)}{reason.closingMessage.length > 140 ? "…" : ""}”</div>}
            </div>
          )}
          <div className="ccm-sec">
            <div className="ccm-lbl">Observação <span>(opcional, só a equipe vê)</span></div>
            <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ex.: cliente vai retornar semana que vem" />
          </div>
          {showCsat && (
            <div className="ccm-sec">
              <div className="ccm-lbl"><Star size={13} /> Pesquisa de satisfação</div>
              <div className="ccm-seg">
                <button type="button" className={csat ? "on" : ""} onClick={() => setCsat(true)}>Enviar pesquisa</button>
                <button type="button" className={!csat ? "on" : ""} onClick={() => setCsat(false)}>Não enviar</button>
              </div>
            </div>
          )}
        </div>
        <div className="ccm-foot">
          {!ok && <span className="ccm-need">Escolha um motivo para encerrar</span>}
          <button type="button" className="ccm-btn ghost" onClick={onCancel}>Cancelar</button>
          <button type="button" className="ccm-btn" disabled={!ok} onClick={() => onConfirm({ reasonId: reason?.id || null, note: note.trim(), csat: showCsat ? csat : false })}>
            <CircleCheck size={15} /> Encerrar
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
