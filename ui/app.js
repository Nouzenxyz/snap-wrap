// A classic entry script also lets a directly opened HTML file show launcher help.
if (location.protocol === "file:") {
  document.getElementById("station").hidden = true;
  document.getElementById("launchHelp").hidden = false;
  document.getElementById("stationTab").disabled = true;
  document.getElementById("libraryTab").disabled = true;
  document.getElementById("settingsTab").disabled = true;
} else {
  function setStationView(photos) {
    document.getElementById("station").classList.toggle("showPhotos", photos);
    document
      .getElementById("recordView")
      .setAttribute("aria-pressed", String(!photos));
    document
      .getElementById("photosView")
      .setAttribute("aria-pressed", String(photos));
  }
  document.getElementById("recordView").onclick = () => setStationView(false);
  document.getElementById("photosView").onclick = () => setStationView(true);
  function openStation() {
    Promise.all([import("./js/station.js"), import("./js/dashboard.js")]).catch(
    () => {
      const message = document.getElementById("message");
      message.hidden = false;
      message.className = "bad";
      message.textContent =
        "The packing station could not load. Restart the recorder and refresh this page.";
    },
    );
  }
  const dialog = document.getElementById("termsDialog");
  const key = "snap-wrap.accepted-terms";
  const version = dialog.dataset.version;
  const checkbox = document.getElementById("agreeTerms");
  const accept = document.getElementById("acceptTerms");
  checkbox.onchange = () => { accept.disabled = !checkbox.checked; };
  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    document.getElementById("themeLight").setAttribute("aria-pressed", String(theme === "light"));
    document.getElementById("themeDark").setAttribute("aria-pressed", String(theme === "dark"));
  }
  for (const [id, theme] of [["themeLight", "light"], ["themeDark", "dark"]]) {
    document.getElementById(id).onclick = () => {
      applyTheme(theme);
      try { localStorage.setItem("snap-wrap.theme", theme); } catch { /* Session only. */ }
    };
  }
  let accepted = false;
  try {
    accepted = !!JSON.parse(localStorage.getItem(key))?.acceptedAt;
    applyTheme(localStorage.getItem("snap-wrap.theme") === "light" ? "light" : "dark");
  } catch { /* A fresh acceptance also works for this session. */ }
  function showTerms() {
    document.getElementById("agreement").hidden = accepted;
    document.getElementById("acceptTerms").hidden = accepted;
    document.getElementById("declineTerms").hidden = accepted;
    document.getElementById("closeTerms").hidden = !accepted;
    dialog.setAttribute("closedby", accepted ? "any" : "none");
    dialog.showModal();
    dialog.querySelector(".termsBody").scrollTop = 0;
  }
  dialog.oncancel = (event) => { if (!accepted) event.preventDefault(); };
  document.getElementById("declineTerms").onclick = () => {
    document.getElementById("termsStatus").textContent =
      "Terms declined. You can close this window, or accept to open the packing station.";
  };
  document.getElementById("acceptTerms").onclick = () => {
    if (!checkbox.checked) return;
    let status = "";
    try {
      localStorage.setItem(key, JSON.stringify({ version, acceptedAt: new Date().toISOString() }));
    } catch {
      status = "Accepted for this session. This browser could not store your choice.";
    }
    accepted = true;
    document.getElementById("termsStatus").textContent = status;
    dialog.close();
    openStation();
    if (status) {
      const message = document.getElementById("message");
      message.textContent = status;
      message.hidden = false;
    }
  };
  document.getElementById("showTerms").onclick = showTerms;
  document.getElementById("closeTerms").onclick = () => dialog.close();
  if (accepted) openStation();
  else showTerms();
}
