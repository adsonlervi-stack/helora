// Favicon do mascote Helora no sistema: bola branca com olhos pretos; pisca e olha para os lados. No Safari fica parado.
(function () {
  var badge = 0;
  function draw(dx, closed) {
    var c = document.createElement("canvas"); c.width = c.height = 64;
    var x = c.getContext("2d");
    var g = x.createRadialGradient(22, 18, 3, 32, 32, 32); g.addColorStop(0, "#ffffff"); g.addColorStop(.75, "#eef3fb"); g.addColorStop(1, "#c9d6ea");
    x.fillStyle = g; x.beginPath(); x.arc(32, 32, 29, 0, Math.PI * 2); x.fill();
    x.lineWidth = 2.5; x.strokeStyle = "#b9c7dd"; x.stroke();
    x.fillStyle = "#101820";
    var h = closed ? 2.5 : 16, y = closed ? 27 : 19;
    x.beginPath(); x.roundRect(21 + dx, y, 8, h, 4); x.roundRect(35 + dx, y, 8, h, 4); x.fill();
    if (badge > 0) {
      // Bolinha vermelha de mensagens não lidas (como o WhatsApp na aba)
      x.fillStyle = "#ff3b30"; x.beginPath(); x.arc(48, 16, 15, 0, Math.PI * 2); x.fill();
      x.lineWidth = 3; x.strokeStyle = "#ffffff"; x.stroke();
      x.fillStyle = "#ffffff"; x.font = "bold " + (badge > 9 ? 17 : 21) + "px -apple-system, Arial, sans-serif"; x.textAlign = "center"; x.textBaseline = "middle";
      x.fillText(badge > 99 ? "99" : String(badge), 48, 17);
    }
    return c.toDataURL("image/png");
  }
  try {
    var F = {};
    var build = function () { F = { c: draw(0, false), b: draw(0, true), l: draw(-5, false), r: draw(5, false) }; };
    build();
    window.addEventListener("helora:unread", function (e) {
      var n = Number(e.detail) || 0;
      if (n === badge) return;
      badge = n; build();
      try { link.href = F.c; } catch (err) {}
    });
    // Teste (Configurações → Notificações): mostra a bolinha "1" e "(1)" no título por 4 segundos
    window.addEventListener("helora:unread-test", function () {
      var keep = badge, title = document.title;
      badge = keep || 1; build(); try { link.href = F.c; } catch (err) {}
      if (!/^\(\d+\+?\)/.test(title)) document.title = "(1) " + title;
      setTimeout(function () { badge = keep; build(); try { link.href = F.c; } catch (err) {} if (document.title === "(1) " + title) document.title = title; }, 4000);
    });
    var link = document.querySelector('link[rel="icon"]');
    if (!link) { link = document.createElement("link"); link.rel = "icon"; document.head.appendChild(link); }
    link.type = "image/png"; link.href = F.c;
    var seq = [[["b", 150], ["c", 0]], [["l", 900], ["c", 300], ["r", 900], ["c", 0]], [["b", 120], ["c", 160], ["b", 120], ["c", 0]]];
    var tick = function () {
      if (!document.hidden) { var s = seq[Math.floor(Math.random() * seq.length)], t = 0; s.forEach(function (st) { setTimeout(function () { link.href = F[st[0]] }, t); t += st[1] }) }
      setTimeout(tick, 2800 + Math.random() * 2800);
    };
    setTimeout(tick, 2000);
  } catch (e) {}
})();
