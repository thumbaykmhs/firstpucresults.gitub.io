import fs from 'fs';
import path from 'path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import type { StreamAggregateStat, StreamKey, StudentResult, SubjectMark } from './src/types/results.ts';

interface SheetConfig {
  stream: StreamKey;
  filename: string;
  partTwoSubjects: { code: string; nameEn: string; nameKn: string }[];
}

const SHEET_CONFIGS: SheetConfig[] = [
  {
    stream: 'ARTS',
    filename: 'FIRST_PUC_ARTS_RESULTS_SHEET_2025-2026_8bc56983',
    partTwoSubjects: [
      { code: '21', nameEn: 'History', nameKn: 'ಇತಿಹಾಸ (History)' },
      { code: '22', nameEn: 'Economics', nameKn: 'ಅರ್ಥಶಾಸ್ತ್ರ (Economics)' },
      { code: '29', nameEn: 'Political Science', nameKn: 'ರಾಜ್ಯಶಾಸ್ತ್ರ (Political Science)' },
      { code: '28', nameEn: 'Sociology', nameKn: 'ಸಮಾಜಶಾಸ್ತ್ರ (Sociology)' },
    ],
  },
  {
    stream: 'COMMERCE',
    filename: 'FIRST_PUC_COMMERCE_RESULTS_SHEET_2025-2026_ffcccd8c',
    partTwoSubjects: [
      { code: '21', nameEn: 'History', nameKn: 'ಇತಿಹಾಸ (History)' },
      { code: '22', nameEn: 'Economics', nameKn: 'ಅರ್ಥಶಾಸ್ತ್ರ (Economics)' },
      { code: '27', nameEn: 'Business Studies', nameKn: 'ವ್ಯವಹಾರ ಅಧ್ಯಯನ (Business Studies)' },
      { code: '30', nameEn: 'Accountancy', nameKn: 'ಲೆಕ್ಕಶಾಸ್ತ್ರ (Accountancy)' },
    ],
  },
  {
    stream: 'SCIENCE',
    filename: 'FIRST_PUC_SCIENCE_RESULTS_2025-2026_972e4e17',
    partTwoSubjects: [
      { code: '33', nameEn: 'Physics', nameKn: 'ಭೌತಶಾಸ್ತ್ರ (Physics)' },
      { code: '34', nameEn: 'Chemistry', nameKn: 'ರಸಾಯನಶಾಸ್ತ್ರ (Chemistry)' },
      { code: '35', nameEn: 'Mathematics', nameKn: 'ಗಣಿತ (Mathematics)' },
      { code: '36', nameEn: 'Biology', nameKn: 'ಜೀವಶಾಸ್ತ್ರ (Biology)' },
    ],
  },
];

const PART_ONE_SUBJECTS = [
  { code: '01', nameEn: 'Kannada', nameKn: 'ಕನ್ನಡ (Kannada)' },
  { code: '02', nameEn: 'English', nameKn: 'ಇಂಗ್ಲಿಷ್ (English)' },
  { code: '03', nameEn: 'Hindi', nameKn: 'ಹಿಂದಿ (Hindi)' },
];

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function parseMarkValue(raw: string | undefined): { marks: number | null; notApplicable: boolean } {
  const cleaned = (raw ?? '').trim().toUpperCase();
  if (!cleaned || cleaned === 'NOT APPLICABLE' || cleaned === 'N/A' || cleaned === '-') {
    return { marks: null, notApplicable: true };
  }
  const parsed = Number(cleaned);
  if (Number.isNaN(parsed)) {
    return { marks: null, notApplicable: true };
  }
  return { marks: parsed, notApplicable: false };
}

function normalizeRegisterNumber(input: string): string {
  return input.trim().toUpperCase().replace(/\s+/g, '');
}

export function normalizeDob(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  // YYYY-MM-DD (from HTML date picker)
  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed);
  if (isoMatch) {
    const [, yyyy, mm, dd] = isoMatch;
    return `${dd.padStart(2, '0')}/${mm.padStart(2, '0')}/${yyyy}`;
  }

  // DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
  const dmyMatch = /^(\d{1,2})[/\-.\s](\d{1,2})[/\-.\s](\d{4})$/.exec(trimmed);
  if (dmyMatch) {
    const [, dd, mm, yyyy] = dmyMatch;
    return `${dd.padStart(2, '0')}/${mm.padStart(2, '0')}/${yyyy}`;
  }

  // DDMMYYYY
  const compactMatch = /^(\d{2})(\d{2})(\d{4})$/.exec(trimmed);
  if (compactMatch) {
    const [, dd, mm, yyyy] = compactMatch;
    return `${dd}/${mm}/${yyyy}`;
  }

  return null;
}

function loadAllResults(): {
  recordsByKey: Map<string, StudentResult>;
  stats: StreamAggregateStat[];
} {
  const recordsByKey = new Map<string, StudentResult>();
  const stats: StreamAggregateStat[] = [];

  for (const config of SHEET_CONFIGS) {
    const filePath = path.resolve(process.cwd(), 'public/assets/aistudio', config.filename);
    if (!fs.existsSync(filePath)) {
      console.warn(`Missing result sheet: ${filePath}`);
      continue;
    }

    const rawContent = fs.readFileSync(filePath, 'utf-8');
    const lines = rawContent.split(/\r?\n/).filter((l) => l.trim().length > 0);

    let totalStudents = 0;
    let passedStudents = 0;
    let distinctionCount = 0;
    let firstClassCount = 0;

    // Skip header row (index 0)
    for (let i = 1; i < lines.length; i++) {
      const cols = parseCsvLine(lines[i]);
      const combinedIdDob = cols[0] ?? '';
      const studentName = (cols[2] ?? '').trim();

      if (!combinedIdDob || !studentName) {
        continue;
      }

      // Extract Register Number + DD/MM/YYYY concatenated at end
      const idMatch = /^([A-Za-z0-9]+?)(\d{2}\/\d{2}\/\d{4})$/.exec(combinedIdDob);
      if (!idMatch) {
        continue;
      }

      const registerNumber = normalizeRegisterNumber(idMatch[1]);
      const dob = idMatch[2];
      const academicYear = cols[1] || '2025-2026';
      const fatherName = cols[3] || '';
      const motherName = cols[4] || '';
      const classAndCombination = cols[5] || `FIRST PUC ${config.stream}`;

      const subjects: SubjectMark[] = [];

      // Part I languages (columns 6, 7, 8)
      PART_ONE_SUBJECTS.forEach((subj, idx) => {
        const { marks, notApplicable } = parseMarkValue(cols[6 + idx]);
        if (!notApplicable) {
          subjects.push({
            code: subj.code,
            nameEn: subj.nameEn,
            nameKn: subj.nameKn,
            part: 'PART_I',
            marks,
            maxMarks: 100,
            minPassing: 35,
            notApplicable: false,
            passed: (marks ?? 0) >= 35,
          });
        }
      });

      const partOneTotal = Number(cols[9] || 0);

      // Part II core subjects (columns 10, 11, 12, 13)
      config.partTwoSubjects.forEach((subj, idx) => {
        const { marks, notApplicable } = parseMarkValue(cols[10 + idx]);
        subjects.push({
          code: subj.code,
          nameEn: subj.nameEn,
          nameKn: subj.nameKn,
          part: 'PART_II',
          marks,
          maxMarks: 100,
          minPassing: 35,
          notApplicable,
          passed: !notApplicable && (marks ?? 0) >= 35,
        });
      });

      const partTwoTotal = Number(cols[14] || 0);
      const grandTotal = Number(cols[15] || 0);
      const percentage = cols[16] || '0.00%';
      const percentageNumeric = Number(percentage.replace('%', '')) || 0;
      const classObtained = (cols[17] || 'FAIL').toUpperCase();
      const resultStatus: 'PASS' | 'FAIL' = (cols[18] || '').toUpperCase() === 'PASS' ? 'PASS' : 'FAIL';

      const record: StudentResult = {
        registerNumber,
        dob,
        academicYear,
        studentName,
        fatherName,
        motherName,
        classAndCombination,
        stream: config.stream,
        partOneTotal,
        partOneMax: 200,
        partTwoTotal,
        partTwoMax: 400,
        grandTotal,
        grandMax: 600,
        percentage,
        percentageNumeric,
        classObtained,
        resultStatus,
        subjects,
      };

      const lookupKey = `${registerNumber}::${dob}`;
      recordsByKey.set(lookupKey, record);

      totalStudents++;
      if (resultStatus === 'PASS') passedStudents++;
      if (classObtained === 'DISTINCTION') distinctionCount++;
      if (classObtained === 'FIRST') firstClassCount++;
    }

    stats.push({
      stream: config.stream,
      totalStudents,
      passedStudents,
      distinctionCount,
      firstClassCount,
      passRate: totalStudents > 0 ? Number(((passedStudents / totalStudents) * 100).toFixed(1)) : 0,
    });
  }

  return { recordsByKey, stats };
}

async function startServer() {
  const app = express();
  app.use(express.json());

  const { recordsByKey, stats } = loadAllResults();

  app.get('/api/results/stats', (_req, res) => {
    res.json({ stats });
  });

  app.post('/api/results/lookup', (req, res) => {
    const rawReg = typeof req.body?.registerNumber === 'string' ? req.body.registerNumber : '';
    const rawDob = typeof req.body?.dob === 'string' ? req.body.dob : '';

    const regNo = normalizeRegisterNumber(rawReg);
    const dob = normalizeDob(rawDob);

    if (!regNo || !rawDob.trim()) {
      return res.status(400).json({ code: 'MISSING_FIELDS' });
    }

    if (!dob) {
      return res.status(400).json({ code: 'INVALID_DOB_FORMAT' });
    }

    const student = recordsByKey.get(`${regNo}::${dob}`);
    if (!student) {
      return res.status(404).json({ code: 'NOT_FOUND' });
    }

    return res.json({ result: student });
  });

  const isProduction = process.env.NODE_ENV === 'production';

  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port} (${recordsByKey.size} records loaded)`);
  });
}

startServer();
