export interface CanonicalDepartmentSpec {
  canonical: string;
  aliases: string[];
}

export const CANONICAL_DEPARTMENTS: CanonicalDepartmentSpec[] = [
  { canonical: 'Anatomy', aliases: ['anatomy', 'anat'] },
  { canonical: 'Physiology', aliases: ['physiology', 'physiol'] },
  { canonical: 'Biochemistry', aliases: ['biochemistry', 'biochem', 'clinical biochemistry'] },
  { canonical: 'Pathology', aliases: ['pathology', 'path', 'histopathology', 'clinical pathology'] },
  { canonical: 'Microbiology', aliases: ['microbiology', 'micro', 'medical microbiology'] },
  { canonical: 'Pharmacology', aliases: ['pharmacology', 'pharma', 'clinical pharmacology'] },
  {
    canonical: 'Forensic Medicine & Toxicology',
    aliases: ['forensic medicine and toxicology', 'forensic medicine', 'fmt', 'forensic science'],
  },
  {
    canonical: 'Community Medicine',
    aliases: [
      'community medicine',
      'psm',
      'spm',
      'preventive and social medicine',
      'social and preventive medicine',
      'public health',
    ],
  },
  {
    canonical: 'General Medicine',
    aliases: ['general medicine', 'medicine', 'internal medicine', 'gen medicine', 'gen med'],
  },
  { canonical: 'Paediatrics', aliases: ['paediatrics', 'pediatrics', 'paeds', 'peds', 'child health'] },
  {
    canonical: 'Dermatology, Venereology & Leprology',
    aliases: [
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
    aliases: ['psychiatry', 'psych', 'mental health', 'behavioural sciences', 'behavioral sciences'],
  },
  {
    canonical: 'Respiratory Medicine',
    aliases: ['respiratory medicine', 'pulmonology', 'pulmonary medicine', 'tb and chest', 'chest medicine'],
  },
  { canonical: 'Emergency Medicine', aliases: ['emergency medicine', 'emergency', 'casualty', 'trauma and emergency'] },
  {
    canonical: 'Physical Medicine & Rehabilitation',
    aliases: ['physical medicine and rehabilitation', 'pmr', 'rehabilitation medicine'],
  },
  { canonical: 'Family Medicine', aliases: ['family medicine'] },
  { canonical: 'Geriatrics', aliases: ['geriatrics', 'geriatric medicine'] },
  { canonical: 'General Surgery', aliases: ['general surgery', 'surgery', 'gen surgery', 'gen surg'] },
  { canonical: 'Orthopaedics', aliases: ['orthopaedics', 'orthopedics', 'ortho', 'orthopaedic surgery', 'orthopedic surgery'] },
  {
    canonical: 'Obstetrics & Gynaecology',
    aliases: [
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
  { canonical: 'Ophthalmology', aliases: ['ophthalmology', 'opthalmology', 'ophthal', 'opthal', 'eye'] },
  {
    canonical: 'Otorhinolaryngology (ENT)',
    aliases: ['otorhinolaryngology', 'otorhinolaryngology ent', 'ent', 'ear nose throat', 'ear nose and throat'],
  },
  {
    canonical: 'Anaesthesiology',
    aliases: ['anaesthesiology', 'anesthesiology', 'anaesthesia', 'anesthesia', 'critical care', 'anaesthesiology and critical care'],
  },
  { canonical: 'Dentistry', aliases: ['dentistry', 'dental', 'dental surgery', 'oral and maxillofacial surgery'] },
  { canonical: 'Radiodiagnosis', aliases: ['radiodiagnosis', 'radiology', 'radio diagnosis', 'radio', 'diagnostic radiology'] },
  {
    canonical: 'Radiotherapy & Oncology',
    aliases: ['radiotherapy and oncology', 'radiotherapy', 'radiation oncology'],
  },
  { canonical: 'Cardiology', aliases: ['cardiology', 'cardio', 'cardiovascular medicine'] },
  { canonical: 'Neurology', aliases: ['neurology', 'neuro', 'neuromedicine'] },
  { canonical: 'Nephrology', aliases: ['nephrology', 'nephro', 'renal medicine'] },
  { canonical: 'Gastroenterology', aliases: ['gastroenterology', 'gastro', 'medical gastroenterology', 'hepatology'] },
  { canonical: 'Endocrinology', aliases: ['endocrinology', 'endocrine'] },
  { canonical: 'Medical Oncology', aliases: ['medical oncology', 'oncology'] },
  { canonical: 'Haematology', aliases: ['haematology', 'hematology', 'clinical haematology', 'clinical hematology'] },
  { canonical: 'Neurosurgery', aliases: ['neurosurgery', 'neuro surgery'] },
  {
    canonical: 'Cardiothoracic & Vascular Surgery',
    aliases: ['cardiothoracic and vascular surgery', 'ctvs', 'cardiothoracic surgery'],
  },
  { canonical: 'Urology', aliases: ['urology', 'genitourinary surgery'] },
  {
    canonical: 'Plastic & Reconstructive Surgery',
    aliases: ['plastic and reconstructive surgery', 'plastic surgery'],
  },
  { canonical: 'Paediatric Surgery', aliases: ['paediatric surgery', 'pediatric surgery'] },
  { canonical: 'Surgical Gastroenterology', aliases: ['surgical gastroenterology', 'sge'] },
  { canonical: 'Surgical Oncology', aliases: ['surgical oncology', 'oncosurgery'] },
  {
    canonical: 'Transfusion Medicine & Immunohematology',
    aliases: ['transfusion medicine and immunohematology', 'transfusion medicine', 'blood bank', 'immunohematology'],
  },
  { canonical: 'Hospital Administration', aliases: ['hospital administration', 'healthcare administration'] },
  {
    canonical: 'Medical Education & Interdisciplinary',
    aliases: ['medical education and interdisciplinary', 'medical education', 'meu', 'interdisciplinary'],
  },
  { canonical: 'Other Medical / Allied', aliases: ['other medical allied', 'other medical', 'other allied', 'other'] },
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

