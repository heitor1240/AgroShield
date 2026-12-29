import { calculateField, type Coordinate } from "@/lib/field";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function toValidCoordinate(latitude: unknown, longitude: unknown): Coordinate | null {
  if (
    latitude === null ||
    longitude === null ||
    latitude === "" ||
    longitude === ""
  ) {
    return null;
  }

  const lat = Number(latitude);
  const lng = Number(longitude);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return null;
  }

  return [lat, lng];
}

function finalizePolygonRing(coordinates: Coordinate[]): Coordinate[] {
  const result = [...coordinates];
  if (result.length >= 2) {
    const first = result[0];
    const last = result[result.length - 1];
    if (first && last && first[0] === last[0] && first[1] === last[1]) {
      result.pop();
    }
  }

  if (result.length < 3) {
    throw new Error("O polígono precisa ter pelo menos 3 vértices válidos.");
  }

  const calc = calculateField(result);
  if (!calc || !Number.isFinite(calc.areaHectares) || calc.areaHectares <= 1e-6) {
    throw new Error("O polígono importado possui área nula ou pontos colineares.");
  }

  return result;
}

function extractOuterRingFromGeometry(geometry: unknown): unknown[] | null {
  if (!isRecord(geometry)) return null;

  const type = geometry["type"];
  const coordinates = geometry["coordinates"];
  if (!Array.isArray(coordinates)) return null;

  if (type === "Polygon") {
    const outerRing = coordinates[0];
    return Array.isArray(outerRing) ? outerRing : null;
  }

  if (type === "MultiPolygon") {
    const firstPolygon = coordinates[0];
    if (!Array.isArray(firstPolygon)) return null;
    const outerRing = firstPolygon[0];
    return Array.isArray(outerRing) ? outerRing : null;
  }

  return null;
}

function extractOuterRingFromGeoJson(data: unknown): unknown[] | null {
  if (!isRecord(data)) return null;

  const type = data["type"];
  if (type === "FeatureCollection") {
    const features = data["features"];
    if (!Array.isArray(features)) return null;
    for (const feature of features) {
      if (isRecord(feature)) {
        const ring = extractOuterRingFromGeometry(feature["geometry"]);
        if (ring) return ring;
      }
    }
    return null;
  }

  if (type === "Feature") {
    return extractOuterRingFromGeometry(data["geometry"]);
  }

  return extractOuterRingFromGeometry(data);
}

function parseGeoJson(content: string): Coordinate[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error("Arquivo GeoJSON inválido. Verifique a sintaxe JSON.");
  }

  const ring = extractOuterRingFromGeoJson(parsed);
  if (!ring) {
    throw new Error("Nenhum polígono válido encontrado no arquivo GeoJSON.");
  }

  const coordinates: Coordinate[] = [];
  for (const point of ring) {
    if (!Array.isArray(point) || point.length < 2) {
      throw new Error("Coordenadas inválidas no polígono GeoJSON.");
    }
    const coord = toValidCoordinate(point[1], point[0]);
    if (!coord) {
      throw new Error(
        "Coordenadas fora dos limites válidos (latitude [-90, 90], longitude [-180, 180]).",
      );
    }
    coordinates.push(coord);
  }

  return finalizePolygonRing(coordinates);
}

function extractKmlCoordinatesText(content: string): string | null {
  if (typeof DOMParser !== "undefined") {
    const parser = new DOMParser();
    const doc = parser.parseFromString(content, "text/xml");

    const polygons = doc.getElementsByTagName("Polygon");
    for (let i = 0; i < polygons.length; i++) {
      const polygon = polygons[i];
      if (!polygon) continue;
      const linearRings = polygon.getElementsByTagName("LinearRing");
      for (let j = 0; j < linearRings.length; j++) {
        const ring = linearRings[j];
        const coords = ring?.getElementsByTagName("coordinates")[0]?.textContent;
        if (coords && coords.trim()) return coords;
      }
      const coords = polygon.getElementsByTagName("coordinates")[0]?.textContent;
      if (coords && coords.trim()) return coords;
    }

    const linearRings = doc.getElementsByTagName("LinearRing");
    for (let i = 0; i < linearRings.length; i++) {
      const ring = linearRings[i];
      const coords = ring?.getElementsByTagName("coordinates")[0]?.textContent;
      if (coords && coords.trim()) return coords;
    }

    const firstCoords = doc.getElementsByTagName("coordinates")[0]?.textContent;
    if (firstCoords && firstCoords.trim()) return firstCoords;

    return null;
  }

  const polygonMatch = content.match(
    /<Polygon\b[^>]*>[\s\S]*?<coordinates\b[^>]*>([\s\S]*?)<\/coordinates>/i,
  );
  if (polygonMatch?.[1]?.trim()) return polygonMatch[1];

  const linearRingMatch = content.match(
    /<LinearRing\b[^>]*>[\s\S]*?<coordinates\b[^>]*>([\s\S]*?)<\/coordinates>/i,
  );
  if (linearRingMatch?.[1]?.trim()) return linearRingMatch[1];

  const coordsMatch = content.match(/<coordinates\b[^>]*>([\s\S]*?)<\/coordinates>/i);
  if (coordsMatch?.[1]?.trim()) return coordsMatch[1];

  return null;
}

function parseKml(content: string): Coordinate[] {
  const rawCoords = extractKmlCoordinatesText(content);
  if (!rawCoords) {
    throw new Error("Nenhuma tag <coordinates> encontrada no arquivo KML.");
  }

  const tokens = rawCoords.trim().replace(/,\s+/g, ",").split(/\s+/).filter(Boolean);
  const coordinates: Coordinate[] = [];

  for (const token of tokens) {
    const parts = token.split(",");
    if (parts.length < 2) {
      throw new Error("Coordenadas inválidas no arquivo KML.");
    }
    const lngRaw = parts[0]?.trim();
    const latRaw = parts[1]?.trim();
    const coord = toValidCoordinate(latRaw, lngRaw);
    if (!coord) {
      throw new Error(
        "Coordenadas fora dos limites válidos (latitude [-90, 90], longitude [-180, 180]).",
      );
    }
    coordinates.push(coord);
  }

  return finalizePolygonRing(coordinates);
}

export function parseFieldGeoContent(content: string, fileName?: string): Coordinate[] {
  const trimmed = content.trim();
  if (!trimmed) {
    throw new Error("O arquivo importado está vazio.");
  }

  const lowerName = fileName?.toLowerCase() ?? "";
  if (lowerName.endsWith(".kml")) {
    return parseKml(trimmed);
  }
  if (lowerName.endsWith(".geojson") || lowerName.endsWith(".json")) {
    return parseGeoJson(trimmed);
  }

  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    return parseGeoJson(trimmed);
  }

  if (/<kml\b|<coordinates\b/i.test(trimmed) || trimmed.startsWith("<")) {
    return parseKml(trimmed);
  }

  throw new Error(
    "Formato de arquivo não suportado. Utilize arquivos GeoJSON (.geojson, .json) ou KML (.kml).",
  );
}
