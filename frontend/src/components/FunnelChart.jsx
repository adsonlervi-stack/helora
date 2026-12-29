import React from "react";

const STAGE_COLORS = {
  received: "#6e7a7a", // Pantone 445 C — neutro, ponto de entrada
  bot: "#2b82ea", // Pantone 2727 C — resolvido pelo bot
  escalated: "#dd8a1f", // atendidas por uma pessoa
  resolved: "#1f9d6b" // concluído
};

export default function FunnelChart({ funnel }) {
  const base = funnel[0]?.value || 1;

  return (
    <div className="funnel">
      {funnel.map((stage) => {
        const pct = Math.round((stage.value / base) * 100);
        const widthPct = Math.max(pct, stage.value > 0 ? 6 : 2);

        return (
          <React.Fragment key={stage.key}>
            <div className="funnel-row">
              <div className="funnel-label">{stage.label}</div>
              <div className="funnel-track">
                <div
                  className="funnel-fill"
                  style={{
                    width: `${widthPct}%`,
                    background: STAGE_COLORS[stage.key] || "var(--accent)"
                  }}
                >
                  {stage.value > 0 ? `${pct}%` : ""}
                </div>
              </div>
              <div className="funnel-value">{stage.value}</div>
            </div>
          </React.Fragment>
        );
      })}
    </div>
  );
}
