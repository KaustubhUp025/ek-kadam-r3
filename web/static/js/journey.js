// Parent page: the three stones show how far the setup has come, and the drop zone
// answers a dragged file. Display only; parent.js still owns every decision.
(() => {
  const cards = el("cards");
  const update = () => {
    const boxes = [...cards.querySelectorAll("input[type=checkbox]")];
    const checked = boxes.length > 0 && boxes.every((box) => box.checked);
    const mark = (id, state) => {
      el(id).className = state;
      el(id).querySelector(".tag").className = `tag ${state}`;
      el(id).querySelector(".tag").textContent = t(`step.${state}`);
    };
    mark("goAdd", boxes.length ? "done" : "now");
    mark("goCheck", checked ? "done" : boxes.length ? "now" : "next");
    mark("goChild", checked ? "now" : "next");
  };
  new MutationObserver(update).observe(cards, { childList: true, subtree: true });
  cards.addEventListener("change", update);
  el("approveAll").addEventListener("click", update);
  update();
  window.addEventListener("ek:lang", update);

  const drop = document.querySelector(".drop");
  for (const type of ["dragenter", "dragover"]) drop.addEventListener(type, () => drop.classList.add("over"));
  for (const type of ["dragleave", "drop"]) drop.addEventListener(type, () => drop.classList.remove("over"));
})();
