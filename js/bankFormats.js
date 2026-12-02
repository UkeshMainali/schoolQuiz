// Question bank file formats: the JSON and Excel templates teachers can
// download, and reading an Excel (.xlsx / .xls) question bank.
//
// An Excel file is turned into the same structure as a JSON file and then
// checked by parseQuestionBank(), so both formats follow the same rules.
//
// Excel layout: a sheet named "Questions" (or the first sheet), one question
// per row, with these headings in row 1 (order does not matter, case and
// spaces are ignored):
//   Grade | Subject | Lesson ID | Lesson title | Question ID | Type | Question |
//   Marks | Option A | Option B | Option C | Option D | Correct answer |
//   Explanation | Accepted answers
// Rows with the same Lesson ID (or Lesson title) form one lesson. More options
// can be added as "Option E", "Option F"... Accepted answers (short answer
// questions) are separated by "|".

import { downloadFile } from "./utilities.js";

const XLSX_URL = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
let xlsxPromise = null;

/** Loads SheetJS from the CDN the first time it is needed. */
export function loadXlsx() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  if (!xlsxPromise) {
    xlsxPromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = XLSX_URL;
      s.async = true;
      s.onload = () => (window.XLSX ? resolve(window.XLSX) : reject(new Error("Excel support did not load.")));
      s.onerror = () => { xlsxPromise = null; s.remove(); reject(new Error("Excel support could not be loaded. Check the internet connection and try again.")); };
      document.head.appendChild(s);
    });
  }
  return xlsxPromise;
}

export function isExcelFile(file) {
  return /\.(xlsx|xls)$/i.test(file?.name || "");
}

const HEADINGS = ["Grade", "Subject", "Lesson ID", "Lesson title", "Question ID", "Type", "Question", "Marks",
  "Option A", "Option B", "Option C", "Option D", "Correct answer", "Explanation", "Accepted answers"];

const key = (h) => String(h ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const cell = (v) => String(v ?? "").trim();

/**
 * Reads an Excel question bank (ArrayBuffer) into the JSON bank structure.
 * Returns { bank } or { error }.
 */
export async function excelToBank(buffer, fileName = "Excel file") {
  const XLSX = await loadXlsx();
  let wb;
  try { wb = XLSX.read(buffer, { type: "array" }); }
  catch { return { error: `${fileName} is not a readable Excel file.` }; }
  const sheetName = wb.SheetNames.find((n) => key(n) === "questions") || wb.SheetNames[0];
  const rows = sheetName ? XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, defval: "", raw: false, blankrows: false }) : [];
  const headerIndex = rows.findIndex((r) => r.some((c) => key(c) === "question"));
  if (headerIndex < 0) return { error: `${fileName}: no "Question" column was found. Use the Excel format from Download format.` };
  const head = rows[headerIndex].map(key);
  const col = (name) => head.indexOf(key(name));
  const optionCols = head.map((h, i) => ({ h, i })).filter((x) => /^option[a-z]$/.test(x.h)).sort((a, b) => a.h.localeCompare(b.h));
  const get = (r, name) => { const i = col(name); return i < 0 ? "" : cell(r[i]); };

  const lessons = new Map();
  let fileGrade = "";
  let fileSubject = "";
  rows.slice(headerIndex + 1).forEach((r) => {
    const text = get(r, "Question");
    if (!text && !optionCols.some((o) => cell(r[o.i]))) return; // empty row
    const lessonId = get(r, "Lesson ID");
    const lessonTitle = get(r, "Lesson title");
    const lkey = lessonId || lessonTitle || "lesson-1";
    if (!lessons.has(lkey)) {
      lessons.set(lkey, { lessonId: lessonId || undefined, title: lessonTitle || (lessonId ? "" : "Lesson 1"), grade: get(r, "Grade") || undefined, questions: [] });
    }
    const lesson = lessons.get(lkey);
    if (!lesson.title && lessonTitle) lesson.title = lessonTitle;
    if (!lesson.grade && get(r, "Grade")) lesson.grade = get(r, "Grade");
    fileGrade ||= get(r, "Grade");
    fileSubject ||= get(r, "Subject");

    const q = {
      id: get(r, "Question ID") || `q${String(lesson.questions.length + 1).padStart(2, "0")}`,
      question: text,
      explanation: get(r, "Explanation")
    };
    const type = get(r, "Type").toLowerCase().replace(/[\s-]+/g, "_");
    if (type) q.type = type;
    const marks = get(r, "Marks");
    if (marks) q.marks = Number(marks);
    const accepted = get(r, "Accepted answers");
    const options = optionCols
      .map((o) => ({ id: o.h.slice(-1), text: cell(r[o.i]) }))
      .filter((o) => o.text);
    const correct = get(r, "Correct answer");
    if (accepted && !options.length) {
      q.acceptedAnswers = accepted.split("|").map((s) => s.trim()).filter(Boolean);
    } else {
      if (options.length) q.options = options;
      if (!q.type && !options.length && /^(true|false)$/i.test(correct)) q.type = "true_false";
      if (correct) q.correctAnswer = correct;
    }
    lesson.questions.push(q);
  });
  if (!lessons.size) return { error: `${fileName} has no questions.` };
  const bank = {
    schemaVersion: "2.0",
    title: fileName.replace(/\.(xlsx|xls)$/i, ""),
    lessons: [...lessons.values()].map((l) => ({ ...l, lessonId: l.lessonId || undefined }))
  };
  if (fileGrade) bank.grade = fileGrade;
  if (fileSubject) bank.subject = fileSubject;
  return { bank };
}

// ---------- templates ----------

const TEMPLATE = {
  schemaVersion: "2.0",
  grade: 7,
  subject: "Computing",
  title: "Grade 7 Lessons 1–2",
  lessons: [
    {
      lessonId: "lesson-1",
      title: "Computer Networks",
      questions: [
        {
          id: "q01",
          type: "multiple_choice",
          question: "Which device forwards data between different networks?",
          marks: 1,
          options: [
            { id: "a", text: "Switch" },
            { id: "b", text: "Router" },
            { id: "c", text: "Hub" },
            { id: "d", text: "Modem" }
          ],
          correctAnswer: "b",
          explanation: "A router forwards data between networks. A switch and a hub connect devices inside one network, and a modem converts signals for the internet line."
        },
        {
          id: "q02",
          type: "true_false",
          question: "A LAN covers a small area such as a school or a home.",
          marks: 1,
          options: [
            { id: "a", text: "True" },
            { id: "b", text: "False" }
          ],
          correctAnswer: "a",
          explanation: "LAN means Local Area Network: it connects devices in a small area such as one building."
        }
      ]
    },
    {
      lessonId: "lesson-2",
      title: "Data Storage",
      questions: [
        {
          id: "q01",
          type: "short_answer",
          question: "How many bits are there in one byte?",
          marks: 1,
          acceptedAnswers: ["8", "eight"],
          caseSensitive: false,
          explanation: "One byte is made of 8 bits."
        }
      ]
    }
  ]
};

export function downloadJsonTemplate() {
  downloadFile("question-bank-format.json", JSON.stringify(TEMPLATE, null, 2), "application/json");
}

export async function downloadExcelTemplate() {
  const XLSX = await loadXlsx();
  const rows = [HEADINGS];
  TEMPLATE.lessons.forEach((l) => l.questions.forEach((q) => {
    const opts = q.type === "short_answer" ? ["", "", "", ""] : [0, 1, 2, 3].map((i) => q.options[i]?.text || "");
    const correct = q.type === "short_answer" ? "" : q.options.find((o) => o.id === q.correctAnswer)?.id.toUpperCase();
    rows.push([TEMPLATE.grade, TEMPLATE.subject, l.lessonId, l.title, q.id, q.type, q.question, q.marks,
      ...opts, correct, q.explanation, (q.acceptedAnswers || []).join(" | ")]);
  }));
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws["!cols"] = [6, 12, 10, 22, 10, 16, 50, 6, 18, 18, 18, 18, 14, 60, 18].map((wch) => ({ wch }));
  const guide = XLSX.utils.aoa_to_sheet([
    ["Column", "What to write"],
    ["Grade", "The grade number, for example 7."],
    ["Subject", "Optional."],
    ["Lesson ID", "Short id such as lesson-1. Rows with the same Lesson ID become one lesson (one quiz)."],
    ["Lesson title", "The lesson name shown to students."],
    ["Question ID", "Optional. q01, q02… Must not repeat inside a lesson."],
    ["Type", "multiple_choice, true_false or short_answer."],
    ["Question", "The question text."],
    ["Marks", "Optional. 1 if left empty."],
    ["Option A–D", "The answer choices. Add Option E, Option F… for more. Leave empty for short_answer."],
    ["Correct answer", "The letter of the correct option (A, B, C or D). For true_false: A (True) or B (False)."],
    ["Explanation", "Why the answer is correct. Shown in Live Classroom and after grading."],
    ["Accepted answers", "short_answer only: every accepted answer, separated by |"]
  ]);
  guide["!cols"] = [{ wch: 18 }, { wch: 100 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Questions");
  XLSX.utils.book_append_sheet(wb, guide, "Guide");
  XLSX.writeFile(wb, "question-bank-format.xlsx");
}
