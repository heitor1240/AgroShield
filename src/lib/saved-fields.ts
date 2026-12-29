import type { Coordinate, Crop } from "@/lib/field";

const STORAGE_KEY = "agroshield:saved-fields:v1";
const MAX_SAVED_FIELDS = 12;

export interface SavedField {
  id: string;
  name: string;
  points: Coordinate[];
  areaHectares: number;
  crop: Crop;
  createdAt: string;
}

function getStorage(): Storage | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

function createFieldId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `field-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function persistSavedFields(fields: SavedField[]): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(fields));
  } catch {
    // Ignora falhas de cota ou modo privado
  }
}

function isValidSavedPoint(point: unknown): point is Coordinate {
  return (
    Array.isArray(point) &&
    point.length >= 2 &&
    typeof point[0] === "number" &&
    typeof point[1] === "number" &&
    Number.isFinite(point[0]) &&
    Number.isFinite(point[1]) &&
    point[0] >= -90 &&
    point[0] <= 90 &&
    point[1] >= -180 &&
    point[1] <= 180
  );
}

export function loadSavedFields(): SavedField[] {
  const storage = getStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is SavedField =>
          Boolean(item) &&
          typeof item === "object" &&
          typeof (item as SavedField).id === "string" &&
          typeof (item as SavedField).name === "string" &&
          Array.isArray((item as SavedField).points) &&
          (item as SavedField).points.length >= 3 &&
          (item as SavedField).points.every(isValidSavedPoint) &&
          typeof (item as SavedField).areaHectares === "number" &&
          Number.isFinite((item as SavedField).areaHectares) &&
          (item as SavedField).areaHectares > 0 &&
          typeof (item as SavedField).crop === "string" &&
          typeof (item as SavedField).createdAt === "string",
      )
      .slice(0, MAX_SAVED_FIELDS);
  } catch {
    return [];
  }
}

export function saveFieldPreset(input: {
  name: string;
  points: Coordinate[];
  areaHectares: number;
  crop: Crop;
}): SavedField[] {
  const existing = loadSavedFields();
  const nextField: SavedField = {
    id: createFieldId(),
    name: input.name.trim() || "Talhão sem nome",
    points: input.points.map(([lat, lng]) => [lat, lng]),
    areaHectares: input.areaHectares,
    crop: input.crop,
    createdAt: new Date().toISOString(),
  };
  const next = [nextField, ...existing].slice(0, MAX_SAVED_FIELDS);
  persistSavedFields(next);
  return next;
}

export function deleteSavedField(id: string): SavedField[] {
  const existing = loadSavedFields();
  const next = existing.filter((field) => field.id !== id);
  persistSavedFields(next);
  return next;
}
