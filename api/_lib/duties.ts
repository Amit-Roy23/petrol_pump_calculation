import type { Json } from './store';

export interface DutyTask {
  id: string;
  name: string;
  nameBn: string;
}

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

/** Task list: the owner's own list from settings when set, else the default seven. */
export function dutyTasks(settings: Json | null): DutyTask[] {
  const list = settings?.dutyTasks;
  if (!Array.isArray(list)) return DEFAULT_DUTY_TASKS;
  const ok = list.filter((x): x is DutyTask => !!x && typeof x === 'object' && typeof (x as DutyTask).id === 'string' && typeof (x as DutyTask).name === 'string' && !!(x as DutyTask).name.trim());
  return ok.length ? ok.map((x) => ({ id: x.id, name: x.name, nameBn: typeof x.nameBn === 'string' ? x.nameBn : '' })) : DEFAULT_DUTY_TASKS;
}
