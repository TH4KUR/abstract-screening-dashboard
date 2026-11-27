export type DepartmentCategory =
  | 'Pre-Clinical'
  | 'Para-Clinical'
  | 'Clinical — Medical & Allied'
  | 'Clinical — Surgical & Allied'
  | 'Super-Specialties & Hospital Services';

export interface CanonicalDepartmentSpec {
  canonical: string;
  category: DepartmentCategory;
  aliases: string[];
}

export const DEPARTMENT_CATEGORIES: DepartmentCategory[] = [
  'Pre-Clinical',
  'Para-Clinical',
  'Clinical — Medical & Allied',
  'Clinical — Surgical & Allied',
  'Super-Specialties & Hospital Services',
];

export const CANONICAL_DEPARTMENTS: CanonicalDepartmentSpec[] = [
  // Pre-Clinical
  {
    canonical: 'Anatomy',
    category: 'Pre-Clinical',
    aliases: ['anatomy', 'anat'],
  },
  {
    canonical: 'Physiology',
    category: 'Pre-Clinical',
    aliases: ['physiology', 'physiol'],
  },
  {
    canonical: 'Biochemistry',
    category: 'Pre-Clinical',
    aliases: ['biochemistry', 'biochem', 'clinical biochemistry'],
  },

  // Para-Clinical
  {
    canonical: 'Pathology',
    category: 'Para-Clinical',
    aliases: ['pathology', 'path', 'histopathology', 'clinical pathology'],
  },
  {
    canonical: 'Microbiology',
    category: 'Para-Clinical',
    aliases: ['microbiology', 'micro', 'medical microbiology'],
  },
  {
    canonical: 'Pharmacology',
    category: 'Para-Clinical',
    aliases: ['pharmacology', 'pharma', 'clinical pharmacology'],
  },
  {
    canonical: 'Forensic Medicine & Toxicology',
    category: 'Para-Clinical',
    aliases: [
      'forensic medicine & toxicology',
      'forensic medicine and toxicology',
      'forensic medicine',
      'fmt',
      'forensic science',
    ],
  },
  {
    canonical: 'Community Medicine',
    category: 'Para-Clinical',
    aliases: [
      'community medicine',
      'psm',
      'spm',
      'preventive and social medicine',
      'social and preventive medicine',
      'public health',
    ],
  },

  // Clinical — Medical & Allied
  {
    canonical: 'General Medicine',
    category: 'Clinical — Medical & Allied',
    aliases: ['general medicine', 'medicine', 'internal medicine', 'gen medicine', 'gen med'],
  },
  {
    canonical: 'Paediatrics',
    category: 'Clinical — Medical & Allied',
    aliases: ['paediatrics', 'pediatrics', 'paeds', 'peds', 'child health'],
  },
  {
    canonical: 'Dermatology, Venereology & Leprology',
    category: 'Clinical — Medical & Allied',
    aliases: [
      'dermatology, venereology & leprology',
      'dermatology venereology and leprology',
      'dermatology',
      'dvl',
      'derma',
      'skin and vd',
      'venereology',
    ],
  },
  {
    canonical: 'Psychiatry',
    category: 'Clinical — Medical & Allied',
    aliases: ['psychiatry', 'psych', 'mental health', 'behavioural sciences', 'behavioral sciences'],
  },
  {
    canonical: 'Respiratory Medicine',
    category: 'Clinical — Medical & Allied',
    aliases: [
      'respiratory medicine',
      'pulmonology',
      'pulmonary medicine',
      'tb and chest',
      'chest medicine',
    ],
  },
  {
    canonical: 'Emergency Medicine',
    category: 'Clinical — Medical & Allied',
    aliases: ['emergency medicine', 'emergency', 'casualty', 'trauma and emergency'],
  },
  {
    canonical: 'Physical Medicine & Rehabilitation',
    category: 'Clinical — Medical & Allied',
    aliases: [
      'physical medicine & rehabilitation',
      'physical medicine and rehabilitation',
      'pmr',
      'rehabilitation medicine',
    ],
  },
  {
    canonical: 'Family Medicine',
    category: 'Clinical — Medical & Allied',
    aliases: ['family medicine'],
  },
  {
    canonical: 'Geriatrics',
    category: 'Clinical — Medical & Allied',
    aliases: ['geriatrics', 'geriatric medicine'],
  },

  // Clinical — Surgical & Allied
  {
    canonical: 'General Surgery',
    category: 'Clinical — Surgical & Allied',
    aliases: ['general surgery', 'surgery', 'gen surgery', 'gen surg'],
  },
  {
    canonical: 'Orthopaedics',
    category: 'Clinical — Surgical & Allied',
    aliases: ['orthopaedics', 'orthopedics', 'ortho', 'orthopaedic surgery', 'orthopedic surgery'],
  },
  {
    canonical: 'Obstetrics & Gynaecology',
    category: 'Clinical — Surgical & Allied',
    aliases: [
      'obstetrics & gynaecology',
      'obstetrics and gynaecology',
      'obstetrics and gynecology',
      'obg',
      'obgyn',
      'ob gyn',
      'obs and gynae',
      'gynaecology',
      'gynecology',
    ],
  },
  {
    canonical: 'Ophthalmology',
    category: 'Clinical — Surgical & Allied',
    aliases: ['ophthalmology', 'opthalmology', 'ophthal', 'opthal', 'eye'],
  },
  {
    canonical: 'Otorhinolaryngology (ENT)',
    category: 'Clinical — Surgical & Allied',
    aliases: [
      'otorhinolaryngology (ent)',
      'otorhinolaryngology',
      'otorhinolaryngology ent',
      'ent',
      'ear nose throat',
      'ear nose and throat',
    ],
  },
  {
    canonical: 'Anaesthesiology',
    category: 'Clinical — Surgical & Allied',
    aliases: [
      'anaesthesiology',
      'anesthesiology',
      'anaesthesia',
      'anesthesia',
      'critical care',
      'anaesthesiology and critical care',
    ],
  },
  {
    canonical: 'Dentistry',
    category: 'Clinical — Surgical & Allied',
    aliases: ['dentistry', 'dental', 'dental surgery', 'oral and maxillofacial surgery'],
  },
  {
    canonical: 'Radiodiagnosis',
    category: 'Clinical — Surgical & Allied',
    aliases: ['radiodiagnosis', 'radiology', 'radio diagnosis', 'radio', 'diagnostic radiology'],
  },
  {
    canonical: 'Radiotherapy & Oncology',
    category: 'Clinical — Surgical & Allied',
    aliases: [
      'radiotherapy & oncology',
      'radiotherapy and oncology',
      'radiotherapy',
      'radiation oncology',
    ],
  },

  // Super-Specialties & Hospital Services
  {
    canonical: 'Cardiology',
    category: 'Super-Specialties & Hospital Services',
    aliases: ['cardiology', 'cardio', 'cardiovascular medicine'],
  },
  {
    canonical: 'Neurology',
    category: 'Super-Specialties & Hospital Services',
    aliases: ['neurology', 'neuro', 'neuromedicine'],
  },
  {
    canonical: 'Nephrology',
    category: 'Super-Specialties & Hospital Services',
    aliases: ['nephrology', 'nephro', 'renal medicine'],
  },
  {
    canonical: 'Gastroenterology',
    category: 'Super-Specialties & Hospital Services',
    aliases: ['gastroenterology', 'gastro', 'medical gastroenterology', 'hepatology'],
  },
  {
    canonical: 'Endocrinology',
    category: 'Super-Specialties & Hospital Services',
    aliases: ['endocrinology', 'endocrine'],
  },
  {
    canonical: 'Medical Oncology',
    category: 'Super-Specialties & Hospital Services',
    aliases: ['medical oncology', 'oncology'],
  },
  {
    canonical: 'Haematology',
    category: 'Super-Specialties & Hospital Services',
    aliases: ['haematology', 'hematology', 'clinical haematology', 'clinical hematology'],
  },
  {
    canonical: 'Neurosurgery',
    category: 'Super-Specialties & Hospital Services',
    aliases: ['neurosurgery', 'neuro surgery'],
  },
  {
    canonical: 'Cardiothoracic & Vascular Surgery',
    category: 'Super-Specialties & Hospital Services',
    aliases: [
      'cardiothoracic & vascular surgery',
      'cardiothoracic and vascular surgery',
      'ctvs',
      'cardiothoracic surgery',
    ],
  },
  {
    canonical: 'Urology',
    category: 'Super-Specialties & Hospital Services',
    aliases: ['urology', 'genitourinary surgery'],
  },
  {
    canonical: 'Plastic & Reconstructive Surgery',
    category: 'Super-Specialties & Hospital Services',
    aliases: [
      'plastic & reconstructive surgery',
      'plastic and reconstructive surgery',
      'plastic surgery',
    ],
  },
  {
    canonical: 'Paediatric Surgery',
    category: 'Super-Specialties & Hospital Services',
    aliases: ['paediatric surgery', 'pediatric surgery'],
  },
  {
    canonical: 'Surgical Gastroenterology',
    category: 'Super-Specialties & Hospital Services',
    aliases: ['surgical gastroenterology', 'sge'],
  },
  {
    canonical: 'Surgical Oncology',
    category: 'Super-Specialties & Hospital Services',
    aliases: ['surgical oncology', 'oncosurgery'],
  },
  {
    canonical: 'Transfusion Medicine & Immunohematology',
    category: 'Super-Specialties & Hospital Services',
    aliases: [
      'transfusion medicine & immunohematology',
      'transfusion medicine and immunohematology',
      'transfusion medicine',
      'blood bank',
      'immunohematology',
    ],
  },
  {
    canonical: 'Hospital Administration',
    category: 'Super-Specialties & Hospital Services',
    aliases: ['hospital administration', 'healthcare administration'],
  },
  {
    canonical: 'Medical Education & Interdisciplinary',
    category: 'Super-Specialties & Hospital Services',
    aliases: ['medical education & interdisciplinary', 'medical education', 'meu', 'interdisciplinary'],
  },
  {
    canonical: 'Other Medical / Allied',
    category: 'Super-Specialties & Hospital Services',
    aliases: ['other medical / allied', 'other medical', 'other allied', 'other'],
  },
];

function normalizeKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^(department|dept\.?)\s+of\s+/i, '')
    .replace(/&/g, ' and ')
    .replace(/[(),/.-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const LOOKUP_MAP = new Map<string, string>();
for (const dept of CANONICAL_DEPARTMENTS) {
  LOOKUP_MAP.set(normalizeKey(dept.canonical), dept.canonical);
  for (const alias of dept.aliases) {
    LOOKUP_MAP.set(normalizeKey(alias), dept.canonical);
  }
}

export function normalizeDepartment(input: string | null | undefined): string | null {
  if (!input) return null;
  const key = normalizeKey(input);
  if (!key) return null;
  return LOOKUP_MAP.get(key) ?? null;
}

export function isCanonicalDepartment(input: string | null | undefined): boolean {
  if (!input) return false;
  return CANONICAL_DEPARTMENTS.some((d) => d.canonical === input);
}

