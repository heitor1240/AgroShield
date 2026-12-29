import { beforeEach, describe, expect, it } from "vitest";
import { EXAMPLE_FIELD } from "@/lib/field";
import {
  deleteSavedField,
  loadSavedFields,
  saveFieldPreset,
} from "@/lib/saved-fields";

describe("saved-fields", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("returns an empty list when nothing is saved", () => {
    expect(loadSavedFields()).toEqual([]);
  });

  it("saves and lists presets with most recent first", () => {
    saveFieldPreset({
      name: "Talhão Norte",
      points: EXAMPLE_FIELD,
      areaHectares: 52.4,
      crop: "Soja",
    });
    const list = saveFieldPreset({
      name: "Talhão Sul",
      points: EXAMPLE_FIELD,
      areaHectares: 38.1,
      crop: "Milho",
    });

    expect(list).toHaveLength(2);
    expect(list[0]?.name).toBe("Talhão Sul");
    expect(list[0]?.crop).toBe("Milho");
    expect(list[1]?.name).toBe("Talhão Norte");
    expect(loadSavedFields()).toEqual(list);
  });

  it("deletes a saved preset by id", () => {
    const first = saveFieldPreset({
      name: "Talhão A",
      points: EXAMPLE_FIELD,
      areaHectares: 20,
      crop: "Soja",
    });
    const second = saveFieldPreset({
      name: "Talhão B",
      points: EXAMPLE_FIELD,
      areaHectares: 30,
      crop: "Trigo",
    });

    const targetId = first[0]!.id;
    expect(second).toHaveLength(2);

    const remaining = deleteSavedField(targetId);
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.name).toBe("Talhão B");
    expect(loadSavedFields()).toEqual(remaining);
  });

  it("limits saved fields to a maximum of 12 (most recent first)", () => {
    for (let i = 1; i <= 15; i += 1) {
      saveFieldPreset({
        name: `Talhão ${i}`,
        points: EXAMPLE_FIELD,
        areaHectares: 10 + i,
        crop: "Soja",
      });
    }

    const saved = loadSavedFields();
    expect(saved).toHaveLength(12);
    expect(saved[0]?.name).toBe("Talhão 15");
    expect(saved[11]?.name).toBe("Talhão 4");
  });

  it("recovers safely when localStorage contains malformed JSON", () => {
    window.localStorage.setItem("agroshield:saved-fields:v1", "{invalid-json");
    expect(loadSavedFields()).toEqual([]);
  });

  it("filters out corrupted items with invalid points or non-finite coordinates", () => {
    window.localStorage.setItem(
      "agroshield:saved-fields:v1",
      JSON.stringify([
        {
          id: "bad-points",
          name: "Corrompido 1",
          points: [[-24.01, "NaN"], [-24.02, -52.43], [-24.03, -52.44]],
          areaHectares: 25,
          crop: "Soja",
          createdAt: "2026-01-01T00:00:00.000Z",
        },
        {
          id: "out-of-range",
          name: "Corrompido 2",
          points: [[-95, -52.44], [-24.02, -52.43], [-24.03, -52.44]],
          areaHectares: 25,
          crop: "Soja",
          createdAt: "2026-01-01T00:00:00.000Z",
        },
        {
          id: "valid-field",
          name: "Talhão Válido",
          points: EXAMPLE_FIELD,
          areaHectares: 52.4,
          crop: "Soja",
          createdAt: "2026-01-01T00:00:00.000Z",
        },
      ]),
    );

    const loaded = loadSavedFields();
    expect(loaded).toHaveLength(1);
    expect(loaded[0]?.id).toBe("valid-field");
  });
});
