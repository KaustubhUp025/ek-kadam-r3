// Step rails (judge page): show which step of a homework question the tour is on.
// Each tile keeps its words; the state is a word too, never only a colour.
window.addEventListener("ek:step", ({ detail }) => {
  for (const rail of document.querySelectorAll("[data-flow]")) {
    [...rail.children].forEach((tile, i) => {
      const state = !detail.step ? "" : i + 1 < detail.step ? "done" : i + 1 === detail.step ? "now" : "next";
      tile.className = state;
      const tag = tile.querySelector(".tag");
      tag.className = `tag ${state}`;
      tag.textContent = { done: "Done", now: "Now", next: "Next" }[state] || "";
    });
  }
});
