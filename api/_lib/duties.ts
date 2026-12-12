import type { Json } from './store';

export interface DutyTask {
  id: string;
  name: string;
  nameBn: string;
}

/** Whose job list: petrol staff, LPG delivery boy or LPG godown keeper. */
export type DutyGroup = 'petrol' | 'delivery' | 'godown';
export const DUTY_GROUPS: DutyGroup[] = ['petrol', 'delivery', 'godown'];

/** "Other" is on every list: the staff member types what they did. */
export const OTHER_TASK: DutyTask = { id: 'other', name: 'Other (write what you did)', nameBn: 'অন্যান্য (কী করলেন লিখুন)' };

/** The petrol pump's daily cleaning jobs, from the owner's list. */
export const DEFAULT_DUTY_TASKS: DutyTask[] = [
  { id: 'water-driveway', name: 'Watering the driveway', nameBn: 'ড্রাইভওয়েতে জল দেওয়া' },
  { id: 'water-garden', name: 'Watering the garden', nameBn: 'বাগানে জল দেওয়া' },
  { id: 'clean-driveway', name: 'Cleaning dirt on the driveway', nameBn: 'ড্রাইভওয়ের ময়লা পরিষ্কার' },
  { id: 'dust-driveway', name: 'Dusting on the driveway', nameBn: 'ড্রাইভওয়েতে ঝাড়ু / ধুলো পরিষ্কার' },
  { id: 'clean-toilet', name: 'Cleaning the toilet', nameBn: 'টয়লেট পরিষ্কার' },
  { id: 'clean-salesroom', name: 'Cleaning the salesroom', nameBn: 'সেলস রুম পরিষ্কার' },
  { id: 'clean-bedding', name: 'Cleaning the bedding', nameBn: 'বিছানাপত্র পরিষ্কার' },
];

/** LPG delivery boy's activities (the vehicle). */
export const DELIVERY_DUTY_TASKS: DutyTask[] = [
  { id: 'car-wash', name: 'Car washing', nameBn: 'গাড়ি ধোয়া' },
  { id: 'car-clean', name: 'Car cleaning', nameBn: 'গাড়ি পরিষ্কার' },
];

/** LPG godown keeper's activities. */
export const GODOWN_DUTY_TASKS: DutyTask[] = [
  { id: 'godown-clean', name: 'Godown cleaning', nameBn: 'গোডাউন পরিষ্কার' },
  { id: 'cyl-weight', name: 'Cylinder weight check for customer', nameBn: 'গ্রাহকের জন্য সিলিন্ডারের ওজন' },
  { id: 'oring-valve', name: 'O-ring / valve checking', nameBn: 'ও-রিং / ভাল্ভ পরীক্ষা' },
];

const DEFAULTS: Record<DutyGroup, DutyTask[]> = { petrol: DEFAULT_DUTY_TASKS, delivery: DELIVERY_DUTY_TASKS, godown: GODOWN_DUTY_TASKS };

function parse(list: unknown): DutyTask[] | null {
  if (!Array.isArray(list)) return null;
  const ok = list.filter((x): x is DutyTask => !!x && typeof x === 'object' && typeof (x as DutyTask).id === 'string' && (x as DutyTask).id !== OTHER_TASK.id && typeof (x as DutyTask).name === 'string' && !!(x as DutyTask).name.trim());
  return ok.length ? ok.map((x) => ({ id: x.id, name: x.name, nameBn: typeof x.nameBn === 'string' ? x.nameBn : '' })) : null;
}

/**
 * The job list of one group: the owner's own list from settings when set
 * (petrol: `dutyTasks`; LPG: `dutyTasksByGroup.delivery / .godown`), else the
 * defaults – always ending with "Other".
 */
export function dutyTasks(settings: Json | null, group: DutyGroup = 'petrol'): DutyTask[] {
  const own = group === 'petrol' ? parse(settings?.dutyTasks) : parse((settings?.dutyTasksByGroup as Json | undefined)?.[group]);
  return [...(own ?? DEFAULTS[group]), OTHER_TASK];
}

/** Which job list a staff member uses, or null (e.g. LPG / wine counter staff). */
export function dutyGroupOf(role: string, businesses: string[]): DutyGroup | null {
  if (role === 'godown') return 'godown';
  if (role === 'delivery') return 'delivery';
  if (role === 'staff' && businesses.includes('petrol')) return 'petrol';
  return null;
}

/** Business a group belongs to. */
export const groupBusiness = (g: DutyGroup) => (g === 'petrol' ? 'petrol' : 'lpg');
