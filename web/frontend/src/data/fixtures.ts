// Typed fixtures for U1 (UI_PLAN_r5). Copy comes from the Penpot frames (penpot_live/screens*.js and
// design_pack/specs). Part 3 replaces these with the hand-written {en, hi} sample packs on the server.
// Clues and ideas never contain a link's answer; expected_slots and forbidden phrases are here only
// so the types are complete: no screen renders them (check_no_answer_leak covers /study in U3).
import type { GlossaryWord, JudgeTelemetry, Link, LinkStatus, Sheet, Slot, WorkbookLang } from "../lib/workbook";

const NOW = "2026-12-08T10:00:00Z";

const base = (id: string, lang: WorkbookLang, title: string, subject: string, original: string): Sheet => ({
  sheet_id: id, family_id: "demo", track: "16plus", subject, title, main_question: "", lang, status: "in_progress", prev_status: null,
  original_text: original, pii_redacted: true, skipped_items: [], cards: [], links: [], active_link_idx: 0,
  session_note: { text: "", wispr: false }, learner_18_plus: true, created_at: NOW, updated_at: NOW, deleted_at: null, expires_at: null,
});

const slot = (slot_id: string, label: string, keywords: string[], hint = "", starter = ""): Slot => ({ slot_id, label, keywords, required: true, hint, starter });

const link = (link_id: number, label: string, prompt: string, idea_text: string, idea_example: string, clues: string[],
  status: LinkStatus, extra: Partial<Link> = {}): Link => ({
  link_id, label, idea_title: "", prompt, idea_text, idea_example, stem_options: null, expected_slots: [], forbidden_answer_phrases: [], clues,
  status, paused_by_doubt_id: null, spoken_text: "", matched_slots: [], max_clue_rung: 0, ...extra,
});

/* ---------------- RBI repo rate (A6–A8, A1r) ---------------- */
export const RBI_ORIGINAL_EN = "When the Reserve Bank of India raises the repo rate under the liquidity adjustment facility, the marginal cost of funds for scheduled commercial banks rises almost immediately. Transmission to lending rates, however, is neither uniform nor instant. Banks reprice fresh loans first, while the stock of existing floating-rate loans resets only at contracted intervals, typically quarterly or half-yearly under the external benchmark regime. Equated monthly instalments therefore rise with a lag, and the squeeze on household disposable income builds gradually. Firms face a similar delay as working-capital lines are renewed. Aggregate demand softens over two to three quarters, and core inflation, which excludes volatile food and fuel, responds more slowly still. Headline inflation may move earlier or later depending on supply shocks, which monetary policy cannot directly address. This transmission lag is why the Monetary Policy Committee frames its decisions on a forward-looking basis, targeting projected inflation rather than the current print.";
const RBI_ORIGINAL_HI = "जब भारतीय रिज़र्व बैंक रेपो रेट बढ़ाता है, तो बैंकों के लिए पैसा उधार लेना लगभग तुरंत महँगा हो जाता है। पर लोन की ब्याज दरों तक यह असर न एक जैसा पहुँचता है, न तुरंत। बैंक पहले नए लोन की दर बदलते हैं, जबकि पुराने फ़्लोटिंग लोन तय समय पर ही रीसेट होते हैं, आम तौर पर हर तीन या छह महीने में। इसलिए ईएमआई देर से बढ़ती है, और घर के ख़र्च के लिए बचा पैसा धीरे-धीरे कम होता है। कारोबारों पर भी ऐसा ही देर से असर होता है। माँग दो-तीन तिमाही में धीमी पड़ती है, और मुख्य महँगाई उससे भी धीरे बदलती है। इसी देरी की वजह से मौद्रिक नीति समिति आगे की महँगाई को देखकर फ़ैसले लेती है।";

export function rbiSheet(lang: WorkbookLang): Sheet {
  const hi = lang === "hi";
  const s = base("rbi-repo", lang, hi ? "आरबीआई रेपो रेट, आसान भाषा में" : "RBI repo rate, explained", hi ? "अर्थशास्त्र" : "Economics",
    hi ? RBI_ORIGINAL_HI : RBI_ORIGINAL_EN);
  s.main_question = hi ? "रेपो रेट बढ़ने पर ईएमआई क्यों देर से बढ़ती है?" : "Why do EMIs rise with a lag when RBI raises the repo rate?";
  s.links = hi ? [
    link(1, "आरबीआई का फ़ैसला", "आरबीआई रेपो रेट बढ़ाता है। इससे सबसे पहले किसके लिए क्या बदलता है?",
      "रेपो रेट वह दर है जिस पर आरबीआई बैंकों को थोड़े समय के लिए पैसा उधार देता है। जब आरबीआई इसे बढ़ाता है, तो बैंकों के लिए उधार महँगा हो जाता है।",
      "जैसे दुकानदार का थोक दाम बढ़ जाए।", ["इन शब्दों को देखें: रेपो रेट · बैंक · उधार", "यह बदलाव पहले बैंकों पर पड़ता है या आम लोगों पर?", "जब आरबीआई रेपो रेट बढ़ाता है, तो बैंकों को…"], "done",
      { idea_title: "रेपो रेट क्या है", spoken_text: "बैंक आरबीआई को ज़्यादा पैसे देते हैं जब वह रेट बढ़ाता है।" }),
    link(2, "बैंकों का उधार ख़र्च", "बैंकों का उधार महँगा होने पर वे लोन की दरों के साथ क्या करते हैं?",
      "जब बैंकों के लिए पैसा महँगा होता है, तो वे भी अपने लोन की दरें बदलते हैं।",
      "जैसे थोक दाम बढ़ने पर दुकान का दाम बढ़ता है।", ["इन शब्दों को देखें: लोन · दर · बैंक", "क्या बैंक यह ख़र्च खुद उठाते हैं, या आगे बढ़ाते हैं?", "बैंकों का उधार महँगा हुआ, इसलिए वे…"], "done",
      { idea_title: "बैंक का ख़र्च बढ़ता है", spoken_text: "लोन महँगे हो जाते हैं।" }),
    link(3, "लोन की ईएमआई", "जब आरबीआई दरें बढ़ाता है, तो बिल्कुल नए लोन और पुराने चल रहे लोन के साथ सबसे पहले क्या होता है?",
      "पुराने लोन अपनी तय तारीख पर ही बदलते हैं, जिसे रीसेट तारीख कहते हैं।",
      "जैसे घर का लोन जो हर 1 अप्रैल को रीसेट होता है।", ["इन शब्दों को देखें: नए लोन · पुराने लोन · रीसेट तारीख", "पहले कौन से लोन बदलते हैं: नए या पुराने?", "नए लोन पहले बदलते हैं, क्योंकि…"], "now",
      { idea_title: "ईएमआई में देरी", spoken_text: "नए लोन को ऊँची दर तुरंत मिलती है।", matched_slots: ["new_first"] }),
    link(4, "ख़र्च और दाम", "ईएमआई बढ़ने के बाद लोगों के ख़र्च और दामों पर असर में समय क्यों लगता है?",
      "जब ईएमआई बढ़ती है, लोगों के पास ख़र्च के लिए कम पैसा बचता है। दाम धीरे-धीरे बदलते हैं।",
      "जैसे महीने का बजट थोड़ा-थोड़ा कसता है।", ["इन शब्दों को देखें: ख़र्च · माँग · दाम", "असर एक दिन में दिखता है या कई महीनों में?", "लोग कम ख़र्च करते हैं, इसलिए…"], "next",
      { idea_title: "माँग और महँगाई" }),
  ] : [
    link(1, "Policy move (RBI)", "RBI raises the repo rate. What changes first, and for whom?",
      "The repo rate is what RBI charges banks to borrow money for a short time. When RBI raises it, borrowing gets costlier for banks.",
      "Like a shopkeeper's wholesale price going up.", ["Look at these words: repo rate · banks · borrow", "Does this change land first on banks or on families?", "When RBI raises the repo rate, banks…"], "done",
      { idea_title: "What is the repo rate", spoken_text: "Banks pay RBI more when it raises the rate." }),
    link(2, "Bank borrowing cost", "When borrowing costs more for banks, what do they do with their loan rates?",
      "When money costs banks more, they change what they charge on loans too.",
      "Like a shop raising its price after the wholesale price goes up.", ["Look at these words: loans · rate · banks", "Do banks keep that cost, or pass it on?", "Borrowing got costlier for banks, so they…"], "done",
      { idea_title: "Banks pass the cost on", spoken_text: "Loans get costlier." }),
    link(3, "Borrower EMIs", "When RBI raises rates, what happens first to brand-new loans versus older existing loans?",
      "Old loans change only on a fixed date, called the reset date.",
      "A home loan that resets every 1 April.", ["Look at these words: repo rate · old loans · reset date", "Is it the new loans or the old loans that change first?", "New loans change first because…"], "now",
      { idea_title: "The EMI lag", spoken_text: "New loans get the higher rate straight away.", matched_slots: ["new_first"] }),
    link(4, "Spending & prices", "After EMIs rise, why does it take time for spending and prices to change?",
      "When EMIs rise, families have less left to spend. Prices change slowly after that.",
      "Like a monthly budget getting tighter bit by bit.", ["Look at these words: spending · demand · prices", "Does it show in a day or over many months?", "People spend less, so…"], "next",
      { idea_title: "Demand and inflation" }),
  ];
  // Answer keys for the Part 3 slot matcher; never rendered.
  s.links[2].expected_slots = [
    slot("new_first", hi ? "नए लोन का पहले बदलना" : "new loans first", ["new", "fresh", "नए", "नया"],
      hi ? "कौन-से लोन को नई दर सबसे पहले मिलती है?" : "Which loans get the new rate first?", hi ? "___ लोन पहले बदलते हैं।" : "___ loans change first."),
    slot("old_reset", hi ? "पुराने लोन की तय तारीख" : "old loans on their set date", ["reset", "रीसेट"],
      hi ? "पुराने लोन की दर कब बदलती है?" : "When does the rate on an older loan change?", hi ? "पुराने लोन ___ पर बदलते हैं।" : "Older loans change on their ___.")];
  s.links[2].quick_fact = hi ? "ईएमआई वह तय रकम है जो हर महीने लोन के लिए दी जाती है।" : "An EMI is the fixed amount paid on a loan every month.";
  s.links[3].expected_slots = [
    slot("less_spending", hi ? "कम ख़र्च" : "less spending", ["less", "spend less", "cut", "कम"],
      hi ? "ईएमआई बढ़ने पर परिवार की ख़रीदारी का क्या होता है?" : "What happens to what families buy when EMIs go up?", hi ? "परिवार ___ ख़र्च करते हैं।" : "Families spend ___."),
    slot("slow_prices", hi ? "दामों का धीरे बदलना" : "prices change slowly", ["slow", "slowly", "months", "gradually", "time", "धीरे", "महीने", "समय"],
      hi ? "दुकान के दाम एक दिन में बदलते हैं या धीरे-धीरे?" : "Do shop prices change in one day or bit by bit?", hi ? "दाम ___ बदलते हैं।" : "Prices change ___.")];
  s.links[2].forbidden_answer_phrases = ["old loans wait for their reset date"];
  s.active_link_idx = 2;
  return s;
}

/* ---------------- Kinematics v = u + at (A7k) ---------------- */
export function kinematicsSheet(lang: WorkbookLang, complete = false): Sheet {
  const hi = lang === "hi";
  const q = hi ? "एक स्कूटर रुकी हालत से चलना शुरू करता है और 5 s तक बराबर 2 m/s² की दर से तेज़ होता है। आख़िर में उसकी रफ़्तार कितनी है?"
    : "A scooter starts from rest and speeds up evenly at 2 m/s² for 5 s. How fast is it going at the end?";
  const s = base("kinematics", lang, hi ? "गति: 𝑣 = 𝑢 + 𝑎𝑡" : "Kinematics: 𝑣 = 𝑢 + 𝑎𝑡", hi ? "भौतिकी" : "Physics", q);
  s.main_question = q;
  const done = (i: number): LinkStatus => (complete ? "done" : i === 0 ? "done" : i === 1 ? "now" : "next");
  s.links = [
    link(1, hi ? "क्या दिया है" : "What is given", hi ? "सवाल में कौन-सी बातें दी गई हैं?" : "What does the question give you?",
      hi ? "हर दी गई बात को एक अक्षर में लिखें।" : "Write each given fact as a letter.", hi ? "जैसे “रुकी हालत से” का मतलब 𝑢 = 0 m/s" : "Like “starts from rest” means 𝑢 = 0 m/s",
      hi ? ["इन शब्दों को देखें: रुकी हालत · 2 m/s² · 5 s", "कौन-सी बात शुरू की रफ़्तार बताती है?", "शुरू की रफ़्तार है…"] : ["Look at these words: from rest · 2 m/s² · 5 s", "Which words tell you the starting speed?", "The starting speed is…"],
      done(0), { idea_title: hi ? "दी गई बातें" : "Given facts", spoken_text: hi ? "शुरू की रफ़्तार शून्य, त्वरण 2, समय 5 सेकंड।" : "Starting speed zero, acceleration 2, time 5 seconds." }),
    link(2, hi ? "कौन-सा नियम लगेगा" : "Which law fits", hi ? "कौन-सा गति का नियम 𝑢, 𝑎 और 𝑡 लेता है, और उसमें दूरी (𝑠) नहीं चाहिए?" : "Which motion law uses 𝑢, 𝑎 and 𝑡, and does not need distance (𝑠)?",
      hi ? "दो नियम दिखाए गए हैं। देखें किसमें दूरी नहीं है।" : "Both laws are shown. Look for the one with no distance in it.", "",
      hi ? ["इन शब्दों को देखें: 𝑢 · 𝑎 · 𝑡", "क्या हमें पता है कि स्कूटर कितनी दूर गया?", "जिस नियम में दूरी नहीं है, वह…"] : ["Look at these words: 𝑢 · 𝑎 · 𝑡", "Do we know how far the scooter went?", "The law with no distance in it is…"],
      done(1), { idea_title: hi ? "सही नियम चुनें" : "Choose the right law", stem_options: { options: ["𝑣 = 𝑢 + 𝑎𝑡", "𝑠 = 𝑢𝑡 + ½𝑎𝑡²"], known_vars: ["𝑢 = 0 m/s", "𝑎 = 2 m/s²", "𝑡 = 5 s"], find_var: "𝑣" },
        spoken_text: complete ? (hi ? "जिसमें दूरी नहीं है, क्योंकि हमें नहीं पता वह कितनी दूर गया" : "The one that has no distance in it, because we do not know how far it went") : "" }),
    link(3, hi ? "मान रखें" : "Put in the values", hi ? "अपने चुने नियम में मान रखें। क्या बचता है?" : "Put your values into the law you chose. What is left to work out?",
      hi ? "हर अक्षर की जगह उसका मान रखें, इकाई के साथ।" : "Swap each letter for its value, with its unit.", "",
      hi ? ["इन शब्दों को देखें: 𝑢 · 𝑎 · 𝑡", "पहले 𝑎 और 𝑡 को गुणा करें या जोड़ें?", "𝑣 = 0 + …"] : ["Look at these words: 𝑢 · 𝑎 · 𝑡", "Do you multiply 𝑎 and 𝑡, or add them?", "𝑣 = 0 + …"], done(2),
      { idea_title: hi ? "मान भरें" : "Substitute values" }),
    link(4, hi ? "इकाई जाँचें" : "Check the units", hi ? "आपके जवाब की इकाई क्या होनी चाहिए, और क्यों?" : "What unit should your answer have, and why?",
      hi ? "रफ़्तार की इकाई दूरी बटा समय होती है।" : "Speed is distance over time.", "",
      hi ? ["इन शब्दों को देखें: m/s² · s", "m/s² को s से गुणा करने पर क्या बचता है?", "इकाई है…"] : ["Look at these words: m/s² · s", "What is left when m/s² is multiplied by s?", "The unit is…"], done(3),
      { idea_title: hi ? "इकाई जाँच" : "Unit check" }),
  ];
  s.links[1].expected_slots = [
    slot("law", hi ? "सही नियम" : "the right law", ["v = u + at", "u + at", "first", "𝑣 = 𝑢 + 𝑎𝑡", "पहला"],
      hi ? "किस नियम में दूरी (𝑠) नहीं आती?" : "Which law has no distance (𝑠) in it?", hi ? "सही नियम ___ है।" : "The law is ___."),
    slot("no_distance", hi ? "दूरी की ज़रूरत न होना" : "no distance needed", ["distance", "how far", "दूरी", "दूर"],
      hi ? "आपने वही नियम क्यों चुना? कौन-सी बात हमें पता नहीं है?" : "Why that law? What do we not know?", hi ? "क्योंकि हमें ___ पता नहीं है।" : "Because we do not know the ___.")];
  s.links[2].expected_slots = [slot("values", hi ? "मान रखना" : "the values put in", ["10", "0 + 2", "2 x 5", "2 × 5", "दस", "ten"],
    hi ? "𝑢, 𝑎 और 𝑡 की जगह कौन-से अंक आएँगे?" : "Which numbers go in place of 𝑢, 𝑎 and 𝑡?", "𝑣 = 0 + ___ × ___")];
  s.links[3].expected_slots = [slot("unit", hi ? "इकाई" : "the unit", ["m/s", "metres per second", "meters per second", "मीटर"],
    hi ? "रफ़्तार किस इकाई में नापते हैं?" : "What unit do we measure speed in?", hi ? "इकाई ___ है।" : "The unit is ___.")];
  s.status = complete ? "completed" : "in_progress";
  s.active_link_idx = complete ? 3 : 1;
  return s;
}

/* ---------------- Notebook (N1–N3) ---------------- */
export const REVISIT = (rbi: Sheet, kin: Sheet): { sheet: Sheet; link: Link }[] =>
  [{ sheet: rbi, link: rbi.links[2] }, { sheet: kin, link: kin.links[1] }];

export const GLOSSARY = (lang: WorkbookLang): GlossaryWord[] => {
  const hi = lang === "hi";
  const w = (word_id: string, term: string, short_answer: string, example: string, source_title: string): GlossaryWord => ({
    word_id, family_id: "demo", term, short_answer, example, source_sheet_id: "rbi-repo", source_title, lang, created_at: NOW, expires_at: null });
  const rbi = hi ? "आरबीआई रेपो रेट" : "RBI repo rate";
  return hi ? [
    w("g1", "रीसेट तारीख", "वह दिन जब बैंक आपके लोन की दर बदल सकता है। कई पुराने लोन हर 3 महीने में ही रीसेट होते हैं।", "हर 1 अप्रैल को रीसेट होने वाला घर का लोन।", rbi),
    w("g2", "रेपो रेट", "वह दर जिस पर आरबीआई बैंकों को थोड़े समय के लिए उधार देता है।", "जैसे दुकानदार का थोक दाम।", rbi),
    w("g3", "ईएमआई", "हर महीने लोन की तय किस्त।", "घर के लोन की मासिक किस्त।", rbi),
    w("g4", "मुख्य महँगाई", "महँगाई, बिना खाने और ईंधन के दामों के।", "कपड़ों और सेवाओं के दाम।", rbi),
    { ...w("g5", "त्वरण", "हर सेकंड रफ़्तार कितनी बढ़ती है।", "हर सेकंड 2 m/s तेज़ होना।", "गति"), source_sheet_id: "kinematics" },
  ] : [
    w("g1", "reset date", "The day your bank is allowed to change your loan rate. Many old loans reset only every 3 months.", "A home loan that resets every 1 April.", rbi),
    w("g2", "repo rate", "What RBI charges banks to borrow money for a short time.", "Like a shopkeeper's wholesale price.", rbi),
    w("g3", "EMI", "The fixed amount you pay on a loan every month.", "The monthly payment on a home loan.", rbi),
    w("g4", "core inflation", "Price rises, leaving out food and fuel.", "The prices of clothes and services.", rbi),
    { ...w("g5", "acceleration", "How much faster something gets every second.", "Getting 2 m/s faster each second.", "Kinematics"), source_sheet_id: "kinematics" },
  ];
};

/* ---------------- A9 X-Ray example (?demo only; the caption says so) ---------------- */
export const JUDGE_DEMO: JudgeTelemetry = {
  name_hidden: true, question_count: 3, max_silence_ms: 4200, leak_checks: 3, leak_blocks: 0, max_clue_rung: 1,
  voice_turns: 3, audio_deleted: true,
};

/* ---------------- A2 parent prep: the EVS worksheet as uploaded (Penpot A2) ---------------- */
export interface PrepSource { subject: string; title: string; skipped: { q: string; text: string }[]; note: string; glossary: Record<string, { term: string; gloss: string; example: string }[]> }
export const EVS_SOURCE = (lang: WorkbookLang): PrepSource => lang === "hi" ? {
  // The page itself stays as uploaded (English); only our note is in Hindi. Card content is never translated.
  ...EVS_SOURCE("en"),
  subject: "कक्षा 4 पर्यावरण",
  // The word stays as it is on the page; its meaning is told in Hindi.
  glossary: { q1: [{ term: "sunlight", gloss: "दिन में सूरज से आने वाली रोशनी।", example: "जैसे सुबह खिड़की से आने वाली रोशनी।" }] },
  note: "Q4 और Q5 में चित्र बनाना या रंग भरना है। इन्हें कागज़ पर करें।",
} : {
  subject: "Class 4 EVS",
  title: "EVS Worksheet · Chapter 3",
  skipped: [{ q: "Q4", text: "Draw a plant and label its parts." }, { q: "Q5", text: "Colour the picture of the water cycle." }],
  note: "Q4 and Q5 need drawing or colouring. Do them on paper.",
  glossary: { q1: [{ term: "sunlight", gloss: "The light that comes from the sun in the day.", example: "Like the light from the window in the morning." }] },
};
