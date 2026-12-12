// One bundle; the page is chosen by path. Round 5 (UI_PLAN_r5): "/" is A1/A1r home, "/prep" A2 parent
// prep (the r4 parent page's logic and every e2e id), "/child" A3–A4s, "/sheet" A5, "/judge" A9,
// "/study" A6–A8, "/notebook" N1–N3, "/educator" unchanged.
import { useCallback, useState } from "react";
import { AppBar } from "./shell/AppBar";
import { SettingsSheet } from "./shell/SettingsSheet";
import { FamilyAccount } from "./parent/FamilyAccount";
import { ShellProvider, useShell } from "./shell/ShellContext";
import { getResume } from "./data";
import { ChildPage } from "./child/ChildPage";
import { ParentPage } from "./parent/ParentPage";
import { JudgePage } from "./judge/JudgePage";
import { SheetPage } from "./sheet/SheetPage";
import { EducatorPage } from "./educator/EducatorPage";
import { HomePage } from "./home/HomePage";
import { StudyPage } from "./study/StudyPage";
import { NotebookPage } from "./notebook/NotebookPage";
import "./styles/child.css";
import "./styles/parent.css";
import "./styles/shell.css";
import "./styles/judge.css";
import "./styles/sheet.css";
import "./styles/educator.css";
import "./styles/r5pages.css";

/** "parent" is A2 at /prep (the name the r4 tests and the shell already use). */
export type Page = "home" | "parent" | "child" | "sheet" | "educator" | "judge" | "study" | "notebook";

const ROUTES: Record<string, Page> = { "/": "home", "/prep": "parent", "/child": "child", "/sheet": "sheet", "/educator": "educator",
  "/judge": "judge", "/study": "study", "/notebook": "notebook" };

export function pageFor(path: string): Page {
  const p = path.replace(/\/+$/, "") || "/";
  return ROUTES[p] ?? "home";
}

const BODY: Record<Exclude<Page, "judge">, () => React.ReactElement> = {
  home: () => <HomePage />, parent: () => <ParentPage />, child: () => <ChildPage />, sheet: () => <SheetPage />,
  educator: () => <EducatorPage />, study: () => <StudyPage />, notebook: () => <NotebookPage />,
};

/** Pages that show "My notebook" in the bar (16+ work). */
const WITH_NOTEBOOK = new Set<Page>(["home", "study", "notebook"]);
/** Grown-up pages where the family account lives in Settings. */
const WITH_ACCOUNT = new Set<Page>(["home", "parent"]);

export function Shell({ page }: { page: Page }) {
  const { lang } = useShell();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const open = useCallback(() => setSettingsOpen(true), []);
  const close = useCallback(() => setSettingsOpen(false), []);
  // /judge has its own bar (Sound, Parent app) and no Settings sheet, as r3's judge.html.
  if (page === "judge") return <JudgePage />;
  return (
    <>
      <AppBar settingsOpen={settingsOpen} onOpenSettings={open} notebook={WITH_NOTEBOOK.has(page) && (page !== "home" || getResume(lang) !== null)} />
      <main className={`page page-${page}`} data-page={page}>{BODY[page]()}</main>
      <SettingsSheet open={settingsOpen} onClose={close} accountSlot={WITH_ACCOUNT.has(page) ? <FamilyAccount /> : undefined} />
    </>
  );
}

export function App() {
  const page = pageFor(window.location.pathname);
  return <ShellProvider page={page}><Shell page={page} /></ShellProvider>;
}
