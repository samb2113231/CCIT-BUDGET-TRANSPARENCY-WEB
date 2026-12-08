try {
  var savedTheme = JSON.parse(localStorage.getItem("theme"));
  document.documentElement.dataset.theme = savedTheme === "dark" ? "dark" : "light";
} catch (e) { document.documentElement.dataset.theme = "light"; }