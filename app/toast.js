(function () {
  let d = {};
  try { d = JSON.parse(decodeURIComponent(escape(atob(new URLSearchParams(location.search).get('d') || '')))); } catch (e) {}
  document.getElementById('ti').textContent = d.title || 'بصمة IBRA';
  document.getElementById('bo').textContent = d.body || '';
  document.getElementById('x').onclick = (e) => { e.stopPropagation(); api.closeAlert(); };
  document.getElementById('t').onclick = () => api.alertAction('open');
  if (d.sound) { try { const au = new Audio(d.sound); au.volume = d.volume == null ? 1 : d.volume; au.play().catch(() => {}); setTimeout(() => au.pause(), 11500); } catch (e) {} }
  else try { const ac = new AudioContext(); [784, 988].forEach((f, i) => { const o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = f; o.connect(g); g.connect(ac.destination); const t = ac.currentTime + i * 0.15; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14); o.start(t); o.stop(t + 0.15); }); } catch (e) {}
  setTimeout(() => api.closeAlert(), 12000);
})();
