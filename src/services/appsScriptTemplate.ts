import { INITIAL_ASSIGNMENTS, SESSION_WEEKS, STUDENTS } from '../shared/classroomData';

export function buildAppsScriptCodeTemplate(): string {
  const studentsJson = JSON.stringify(STUDENTS);
  const assignmentsJson = JSON.stringify(INITIAL_ASSIGNMENTS);
  const freeWeeksJson = JSON.stringify(
    SESSION_WEEKS.filter((w) => w.isFreeCredit).map((w) => ({
      week: w.week,
      date: w.date,
    }))
  );
  const allWeeksJson = JSON.stringify(
    SESSION_WEEKS.map((w) => ({
      week: w.week,
      date: w.date,
      isFreeCredit: w.isFreeCredit,
      topic: w.topic,
      startTime: w.startTime || '14:55',
      endTime: w.endTime || '15:50',
    }))
  );

  return `// ============================================================================
// AI Creative Classroom - Google Sheets & Google Drive Backend (Apps Script)
// วิธีติดตั้ง:
// 1. เปิด Google Sheet ของคุณ > เมนู ส่วนขยาย (Extensions) > Apps Script
// 2. ลบโค้ดเดิมทั้งหมด แล้ววางโค้ดนี้ลงไป แล้วกดบันทึก (Ctrl+S)
// 3. กด "ทำให้ใช้งานได้ (Deploy)" > "การทำให้ใช้งานได้รายการใหม่ (New deployment)"
//    - ประเภท: เว็บแอป (Web app)
//    - ดำเนินการในชื่อ: ฉัน (Me)
//    - ผู้ที่มีสิทธิ์เข้าถึง: ทุกคน (Anyone)
// 4. คัดลอก URL เว็บแอป (/exec) มาวางในหน้าเว็บของห้องเรียน
// ============================================================================

const DRIVE_FOLDER_NAME = 'AI Creative Classroom - ผลงานนักเรียน';
const TAB_STUDENTS = 'Students';
const TAB_ATTENDANCE = 'Attendance';
const TAB_ASSIGNMENTS = 'Assignments';
const TAB_SUBMISSIONS = 'Submissions';
const TAB_WEEKS = 'Weeks';

const DEFAULT_STUDENTS = ${studentsJson};
const DEFAULT_ASSIGNMENTS = ${assignmentsJson};
const FREE_WEEKS = ${freeWeeksJson};
const ALL_WEEKS = ${allWeeksJson};

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function getOrCreateFolder() {
  const props = PropertiesService.getScriptProperties();
  const savedId = props.getProperty('DRIVE_FOLDER_ID');
  if (savedId) {
    try {
      const f = DriveApp.getFolderById(savedId);
      if (f && !f.isTrashed()) return f;
    } catch (e) {}
  }
  const it = DriveApp.getFoldersByName(DRIVE_FOLDER_NAME);
  if (it.hasNext()) {
    const f = it.next();
    props.setProperty('DRIVE_FOLDER_ID', f.getId());
    return f;
  }
  const created = DriveApp.createFolder(DRIVE_FOLDER_NAME);
  props.setProperty('DRIVE_FOLDER_ID', created.getId());
  return created;
}

function ensureSheetStructure() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  let shStudents = ss.getSheetByName(TAB_STUDENTS);
  if (!shStudents) shStudents = ss.insertSheet(TAB_STUDENTS);
  if (shStudents.getLastRow() === 0) {
    const rows = [['order', 'id', 'name', 'grade', 'room', 'number']];
    DEFAULT_STUDENTS.forEach(function (s) {
      rows.push([s.order, s.id, s.name, s.grade, s.room, s.number]);
    });
    shStudents.getRange(1, 1, rows.length, 6).setValues(rows);
  }

  let shAtt = ss.getSheetByName(TAB_ATTENDANCE);
  if (!shAtt) shAtt = ss.insertSheet(TAB_ATTENDANCE);
  if (shAtt.getLastRow() === 0) {
    const rows = [['key', 'studentId', 'week', 'status', 'checkedAt', 'source']];
    FREE_WEEKS.forEach(function (w) {
      DEFAULT_STUDENTS.forEach(function (s) {
        rows.push([s.id + '_' + w.week, s.id, w.week, 'present', w.date + 'T15:00:00+07:00', 'free_credit']);
      });
    });
    shAtt.getRange(1, 1, rows.length, 6).setValues(rows);
  }

  let shAssign = ss.getSheetByName(TAB_ASSIGNMENTS);
  if (!shAssign) shAssign = ss.insertSheet(TAB_ASSIGNMENTS);
  if (shAssign.getLastRow() === 0) {
    const rows = [[
      'id', 'order', 'title', 'subtitle', 'mission', 'description',
      'stepsJson', 'samplePrompt', 'sampleImageUrl', 'topicOptionsJson',
      'fieldsJson', 'maxScore', 'isPublished', 'createdAt'
    ]];
    DEFAULT_ASSIGNMENTS.forEach(function (a) {
      rows.push([
        a.id, a.order, a.title, a.subtitle, a.mission, a.description,
        JSON.stringify(a.steps || []), a.samplePrompt || '', a.sampleImageUrl || '',
        JSON.stringify(a.topicOptions || []), JSON.stringify(a.fields || []),
        a.maxScore, a.isPublished ? 'TRUE' : 'FALSE', a.createdAt
      ]);
    });
    shAssign.getRange(1, 1, rows.length, 14).setValues(rows);
  }

  let shSub = ss.getSheetByName(TAB_SUBMISSIONS);
  if (!shSub) shSub = ss.insertSheet(TAB_SUBMISSIONS);
  if (shSub.getLastRow() === 0) {
    shSub.getRange(1, 1, 1, 12).setValues([[
      'id', 'assignmentId', 'studentId', 'answersJson', 'promptText',
      'imageUrl', 'driveFileId', 'imageOriginalName', 'score', 'feedback',
      'submittedAt', 'gradedAt'
    ]]);
  }

  let shWeeks = ss.getSheetByName(TAB_WEEKS);
  if (!shWeeks) shWeeks = ss.insertSheet(TAB_WEEKS);
  if (shWeeks.getLastRow() === 0) {
    const rows = [['week', 'date', 'isFreeCredit', 'topic', 'startTime', 'endTime']];
    ALL_WEEKS.forEach(function (w) {
      rows.push([w.week, w.date, w.isFreeCredit ? 'TRUE' : 'FALSE', w.topic || '', w.startTime || '14:55', w.endTime || '15:50']);
    });
    shWeeks.getRange(1, 1, rows.length, 6).setValues(rows);
  }

  return { ss, shStudents, shAtt, shAssign, shSub, shWeeks };
}

function readWeeksFromSheet(shWeeks) {
  const weekRows = shWeeks.getLastRow() > 1 ? shWeeks.getRange(2, 1, shWeeks.getLastRow() - 1, 6).getValues() : [];
  if (!weekRows.length) return ALL_WEEKS;
  return weekRows
    .map(function (r) {
      const wk = Number(r[0]);
      if (!wk) return null;
      const rawDate = r[1] instanceof Date
        ? Utilities.formatDate(r[1], 'Asia/Bangkok', 'yyyy-MM-dd')
        : String(r[1] || '').trim();
      return {
        week: wk,
        date: rawDate,
        isFreeCredit: String(r[2] || '').toUpperCase() === 'TRUE',
        topic: String(r[3] || ''),
        startTime: String(r[4] || '14:55').trim() || '14:55',
        endTime: String(r[5] || '15:50').trim() || '15:50'
      };
    })
    .filter(function (w) { return w && w.date; })
    .sort(function (a, b) { return a.week - b.week; });
}

function readAllState() {
  const { ss, shStudents, shAtt, shAssign, shSub, shWeeks } = ensureSheetStructure();
  const folder = getOrCreateFolder();
  const props = PropertiesService.getScriptProperties();
  const hasTeacherPin = Boolean(props.getProperty('TEACHER_PIN'));
  const weeks = readWeeksFromSheet(shWeeks);

  const studentRows = shStudents.getLastRow() > 1 ? shStudents.getRange(2, 1, shStudents.getLastRow() - 1, 6).getValues() : [];
  const students = studentRows
    .filter(function (r) { return String(r[1] || '').trim() && String(r[2] || '').trim(); })
    .map(function (r, idx) {
      return {
        order: Number(r[0]) || idx + 1,
        id: String(r[1]).trim(),
        name: String(r[2]).trim(),
        grade: String(r[3] || 'ม.5').trim(),
        room: String(r[4] || '').trim(),
        number: Number(r[5]) || 1
      };
    })
    .sort(function (a, b) { return a.order - b.order; });

  const assignRows = shAssign.getLastRow() > 1 ? shAssign.getRange(2, 1, shAssign.getLastRow() - 1, 14).getValues() : [];
  const assignments = assignRows
    .filter(function (r) { return String(r[0] || '').trim() && String(r[2] || '').trim(); })
    .map(function (r, idx) {
      var steps = [];
      var topicOptions = [];
      var fields = [];
      try { steps = r[6] ? JSON.parse(String(r[6])) : []; } catch (e) {}
      try { topicOptions = r[9] ? JSON.parse(String(r[9])) : []; } catch (e) {}
      try { fields = r[10] ? JSON.parse(String(r[10])) : []; } catch (e) {}
      return {
        id: String(r[0]).trim(),
        order: Number(r[1]) || idx + 1,
        title: String(r[2]).trim(),
        subtitle: String(r[3] || ''),
        mission: String(r[4] || ''),
        description: String(r[5] || ''),
        steps: steps.length ? steps : undefined,
        samplePrompt: r[7] ? String(r[7]) : undefined,
        sampleImageUrl: r[8] ? String(r[8]) : undefined,
        topicOptions: topicOptions.length ? topicOptions : undefined,
        fields: fields,
        maxScore: Number(r[11]) || 20,
        isPublished: String(r[12] || 'TRUE').toUpperCase() !== 'FALSE',
        createdAt: String(r[13] || new Date().toISOString())
      };
    })
    .sort(function (a, b) { return a.order - b.order; });

  const attRows = shAtt.getLastRow() > 1 ? shAtt.getRange(2, 1, shAtt.getLastRow() - 1, 6).getValues() : [];
  const attendance = {};
  attRows.forEach(function (r) {
    const sid = String(r[1] || '').trim();
    const wk = Number(r[2]);
    const st = String(r[3] || '').trim();
    if (sid && wk && (st === 'present' || st === 'absent')) {
      attendance[sid + '_' + wk] = {
        studentId: sid,
        week: wk,
        status: st,
        checkedAt: r[4] ? String(r[4]) : null,
        source: String(r[5] || 'teacher')
      };
    }
  });

  const subRows = shSub.getLastRow() > 1 ? shSub.getRange(2, 1, shSub.getLastRow() - 1, 12).getValues() : [];
  const submissions = {};
  subRows.forEach(function (r) {
    const id = String(r[0] || '').trim();
    const aid = String(r[1] || '').trim();
    const sid = String(r[2] || '').trim();
    if (!id || !aid || !sid) return;
    var answers = {};
    try { answers = r[3] ? JSON.parse(String(r[3])) : {}; } catch (e) {}
    const rawScore = r[8];
    const score = rawScore !== '' && rawScore !== null && rawScore !== undefined ? Number(rawScore) : null;
    submissions[id] = {
      id: id,
      assignmentId: aid,
      studentId: sid,
      answers: answers,
      promptText: String(r[4] || ''),
      imageUrl: r[5] ? String(r[5]) : null,
      driveFileId: r[6] ? String(r[6]) : null,
      imageOriginalName: r[7] ? String(r[7]) : null,
      score: score !== null && !isNaN(score) ? score : null,
      feedback: String(r[9] || ''),
      submittedAt: String(r[10] || new Date().toISOString()),
      gradedAt: r[11] ? String(r[11]) : null
    };
  });

  return {
    ok: true,
    spreadsheetId: ss.getId(),
    spreadsheetTitle: ss.getName(),
    spreadsheetUrl: ss.getUrl(),
    driveFolderId: folder.getId(),
    driveFolderUrl: folder.getUrl(),
    hasTeacherPin: hasTeacherPin,
    students: students,
    weeks: weeks,
    assignments: assignments,
    attendance: attendance,
    submissions: submissions
  };
}

function verifyTeacherPin(pin) {
  const props = PropertiesService.getScriptProperties();
  const saved = props.getProperty('TEACHER_PIN');
  if (!saved) {
    throw new Error('ยังไม่ได้ตั้งรหัสผ่านครูผู้สอนในโหมด Apps Script');
  }
  if (String(pin || '').trim() !== saved) {
    throw new Error('รหัสผ่านครูผู้สอนไม่ถูกต้อง');
  }
}

function upsertRow(sheet, keyValue, rowValues, colCount) {
  const lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    const keys = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
    for (var i = 0; i < keys.length; i++) {
      if (String(keys[i][0]).trim() === String(keyValue).trim()) {
        sheet.getRange(i + 2, 1, 1, colCount).setValues([rowValues]);
        return;
      }
    }
  }
  sheet.appendRow(rowValues);
}

function getBangkokNow() {
  const now = new Date();
  const bkkStr = Utilities.formatDate(now, 'Asia/Bangkok', 'yyyy-MM-dd|HH|mm|u');
  const parts = bkkStr.split('|');
  return {
    isoDate: parts[0],
    hour: Number(parts[1]),
    minute: Number(parts[2]),
    totalMinutes: Number(parts[1]) * 60 + Number(parts[2]),
    dayOfWeek: Number(parts[3]), // 4 = Thursday
    nowIso: now.toISOString()
  };
}

function doGet(e) {
  try {
    return jsonResponse(readAllState());
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const body = JSON.parse(e.postData.contents || '{}');
    const action = body.action;
    const { shStudents, shAtt, shAssign, shSub, shWeeks } = ensureSheetStructure();

    if (action === 'setupOrVerifyTeacher') {
      const props = PropertiesService.getScriptProperties();
      const existing = props.getProperty('TEACHER_PIN');
      const pin = String(body.pin || '').trim();
      if (!pin || pin.length < 4) throw new Error('รหัสผ่านครูผู้สอนต้องมีอย่างน้อย 4 ตัวอักษร');
      if (!existing) {
        props.setProperty('TEACHER_PIN', pin);
        return jsonResponse({ ok: true, message: 'ตั้งรหัสผ่านครูผู้สอนและเข้าสู่ระบบสำเร็จ' });
      }
      if (pin !== existing) throw new Error('รหัสผ่านครูผู้สอนไม่ถูกต้อง');
      return jsonResponse({ ok: true, message: 'เข้าสู่โหมดครูผู้สอนเรียบร้อยแล้ว' });
    }

    if (action === 'checkin') {
      const studentId = String(body.studentId || '').trim();
      const bkk = getBangkokNow();
      const activeWeeks = readWeeksFromSheet(shWeeks);
      const weekObj = activeWeeks.filter(function (w) { return w.date === bkk.isoDate; })[0];
      if (!weekObj) {
        throw new Error('วันนี้ไม่ได้กำหนดเป็นวันเช็คชื่อในตาราง 20 สัปดาห์ (เปิดเฉพาะวันพฤหัสบดีหรือวันที่ครูกำหนด)');
      }
      if (weekObj.isFreeCredit) {
        return jsonResponse({ ok: true, message: 'สัปดาห์ที่ ' + weekObj.week + ' บันทึกมาเรียนฟรีทุกคนแล้ว' });
      }
      const startParts = String(weekObj.startTime || '14:55').split(':');
      const endParts = String(weekObj.endTime || '15:50').split(':');
      const startMin = (Number(startParts[0]) * 60 + Number(startParts[1])) || (14 * 60 + 55);
      const endMin = (Number(endParts[0]) * 60 + Number(endParts[1])) || (15 * 60 + 50);
      if (bkk.totalMinutes < startMin || bkk.totalMinutes > endMin) {
        throw new Error('อยู่นอกเวลาเช็คชื่อ (เปิดรับ ' + (weekObj.startTime || '14:55') + ' – ' + (weekObj.endTime || '15:50') + ' น.)');
      }
      const key = studentId + '_' + weekObj.week;
      upsertRow(shAtt, key, [key, studentId, weekObj.week, 'present', bkk.nowIso, 'self_checkin'], 6);
      return jsonResponse({ ok: true, message: 'เช็คชื่อบันทึกลง Google Sheets เรียบร้อยแล้ว' });
    }

    if (action === 'submitWorksheet') {
      const studentId = String(body.studentId || '').trim();
      const assignmentId = String(body.assignmentId || '').trim();
      const subId = assignmentId + '_' + studentId;
      let imageUrl = body.existingImageUrl || '';
      let driveFileId = body.existingDriveFileId || '';
      let imageOriginalName = body.imageOriginalName || '';

      if (body.imageBase64 && body.imageMimeType) {
        const folder = getOrCreateFolder();
        const bytes = Utilities.base64Decode(body.imageBase64);
        const ext = String(body.imageOriginalName || 'work.jpg').split('.').pop() || 'jpg';
        const filename = assignmentId + '_' + studentId + '_' + Date.now() + '.' + ext;
        const blob = Utilities.newBlob(bytes, body.imageMimeType, filename);
        const file = folder.createFile(blob);
        try {
          file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
        } catch (shareErr) {}
        driveFileId = file.getId();
        imageUrl = 'https://drive.google.com/thumbnail?id=' + driveFileId + '&sz=w1200';
      }

      if (!imageUrl) throw new Error('กรุณาแนบไฟล์ภาพผลงานก่อนส่งใบงาน');

      const nowIso = new Date().toISOString();
      upsertRow(shSub, subId, [
        subId,
        assignmentId,
        studentId,
        JSON.stringify(body.answers || {}),
        String(body.promptText || '').slice(0, 4000),
        imageUrl,
        driveFileId,
        imageOriginalName,
        body.existingScore !== null && body.existingScore !== undefined ? body.existingScore : '',
        String(body.existingFeedback || ''),
        nowIso,
        body.existingGradedAt || ''
      ], 12);

      return jsonResponse({ ok: true, message: 'ส่งใบงานไปยัง Google Drive และ Google Sheets เรียบร้อยแล้ว' });
    }

    // Teacher-only operations below
    verifyTeacherPin(body.teacherPin);

    if (action === 'saveStudent') {
      const students = Array.isArray(body.students) ? body.students : [];
      shStudents.clearContents();
      const rows = [['order', 'id', 'name', 'grade', 'room', 'number']];
      students.forEach(function (s) {
        rows.push([Number(s.order) || 1, String(s.id), String(s.name), String(s.grade), String(s.room), Number(s.number) || 1]);
      });
      shStudents.getRange(1, 1, rows.length, 6).setValues(rows);
      return jsonResponse({ ok: true });
    }

    if (action === 'setAttendance') {
      const studentId = String(body.studentId || '').trim();
      const week = Number(body.week);
      const status = body.status === 'present' ? 'present' : 'absent';
      const key = studentId + '_' + week;
      upsertRow(shAtt, key, [key, studentId, week, status, new Date().toISOString(), 'teacher'], 6);
      return jsonResponse({ ok: true });
    }

    if (action === 'clearAttendance') {
      const key = String(body.studentId || '').trim() + '_' + Number(body.week);
      const lastRow = shAtt.getLastRow();
      if (lastRow > 1) {
        const keys = shAtt.getRange(2, 1, lastRow - 1, 1).getValues();
        for (var i = keys.length - 1; i >= 0; i--) {
          if (String(keys[i][0]).trim() === key) {
            shAtt.deleteRow(i + 2);
          }
        }
      }
      return jsonResponse({ ok: true });
    }

    if (action === 'bulkAttendance') {
      const records = Array.isArray(body.records) ? body.records : [];
      shAtt.clearContents();
      const rows = [['key', 'studentId', 'week', 'status', 'checkedAt', 'source']];
      records.forEach(function (r) {
        rows.push([r.studentId + '_' + r.week, r.studentId, r.week, r.status, r.checkedAt || '', r.source || 'teacher']);
      });
      shAtt.getRange(1, 1, rows.length, 6).setValues(rows);
      return jsonResponse({ ok: true });
    }

    if (action === 'gradeSubmission') {
      const sub = body.submission;
      upsertRow(shSub, sub.id, [
        sub.id, sub.assignmentId, sub.studentId,
        JSON.stringify(sub.answers || {}), sub.promptText || '',
        sub.imageUrl || '', sub.driveFileId || '', sub.imageOriginalName || '',
        sub.score !== null && sub.score !== undefined ? sub.score : '',
        sub.feedback || '', sub.submittedAt || new Date().toISOString(), sub.gradedAt || new Date().toISOString()
      ], 12);
      return jsonResponse({ ok: true });
    }

    if (action === 'createAssignment') {
      const a = body.assignment;
      upsertRow(shAssign, a.id, [
        a.id, a.order, a.title, a.subtitle, a.mission, a.description,
        JSON.stringify(a.steps || []), a.samplePrompt || '', a.sampleImageUrl || '',
        JSON.stringify(a.topicOptions || []), JSON.stringify(a.fields || []),
        a.maxScore, a.isPublished ? 'TRUE' : 'FALSE', a.createdAt
      ], 14);
      return jsonResponse({ ok: true });
    }

    if (action === 'saveWeeks') {
      const weeks = Array.isArray(body.weeks) ? body.weeks : [];
      shWeeks.clearContents();
      const rows = [['week', 'date', 'isFreeCredit', 'topic', 'startTime', 'endTime']];
      weeks.forEach(function (w) {
        rows.push([
          Number(w.week) || 1,
          String(w.date || ''),
          w.isFreeCredit ? 'TRUE' : 'FALSE',
          String(w.topic || ''),
          String(w.startTime || '14:55'),
          String(w.endTime || '15:50')
        ]);
      });
      shWeeks.getRange(1, 1, rows.length, 6).setValues(rows);
      return jsonResponse({ ok: true });
    }

    throw new Error('ไม่พบคำสั่งที่ร้องขอ: ' + action);
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    lock.releaseLock();
  }
}
`;
}
