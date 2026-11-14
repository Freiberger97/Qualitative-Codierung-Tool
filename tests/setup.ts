// Tests prüfen die deutsche Oberfläche (Sprache wird sonst aus dem Browser erkannt)
try {
  localStorage.setItem('qualicode:lang', 'de');
} catch {
  /* Node-Umgebung ohne localStorage */
}
