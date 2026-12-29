import { describe, expect, it } from "vitest";
import { parseFieldGeoContent } from "@/lib/field-import";

describe("parseFieldGeoContent", () => {
  it("parses a GeoJSON FeatureCollection with Polygon and removes duplicate closing vertex", () => {
    const geojson = JSON.stringify({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { name: "Talhão 1" },
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [-52.4415, -24.0118],
                [-52.4338, -24.0125],
                [-52.4348, -24.0182],
                [-52.4425, -24.0175],
                [-52.4415, -24.0118],
              ],
            ],
          },
        },
      ],
    });

    expect(parseFieldGeoContent(geojson, "talhao.geojson")).toEqual([
      [-24.0118, -52.4415],
      [-24.0125, -52.4338],
      [-24.0182, -52.4348],
      [-24.0175, -52.4425],
    ]);
  });

  it("parses a GeoJSON MultiPolygon taking the outer ring of the first polygon", () => {
    const geojson = JSON.stringify({
      type: "MultiPolygon",
      coordinates: [
        [
          [
            [-52.44, -24.01],
            [-52.43, -24.01],
            [-52.43, -24.02],
          ],
        ],
      ],
    });

    expect(parseFieldGeoContent(geojson, "talhao.json")).toEqual([
      [-24.01, -52.44],
      [-24.01, -52.43],
      [-24.02, -52.43],
    ]);
  });

  it("parses KML coordinates with altitude and removes duplicate closing vertex", () => {
    const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <Placemark>
      <Polygon>
        <outerBoundaryIs>
          <LinearRing>
            <coordinates>
              -52.4415,-24.0118,620
              -52.4338,-24.0125,625
              -52.4348,-24.0182,618
              -52.4415,-24.0118,620
            </coordinates>
          </LinearRing>
        </outerBoundaryIs>
      </Polygon>
    </Placemark>
  </Document>
</kml>`;

    expect(parseFieldGeoContent(kml, "talhao.kml")).toEqual([
      [-24.0118, -52.4415],
      [-24.0125, -52.4338],
      [-24.0182, -52.4348],
    ]);
  });

  it("throws an error for a polygon with fewer than 3 unique vertices", () => {
    const invalidGeoJson = JSON.stringify({
      type: "Polygon",
      coordinates: [
        [
          [-52.4415, -24.0118],
          [-52.4338, -24.0125],
          [-52.4415, -24.0118],
        ],
      ],
    });

    expect(() => parseFieldGeoContent(invalidGeoJson, "invalido.geojson")).toThrow(
      /pelo menos 3 vértices/i,
    );
  });

  it("throws an error for out-of-range coordinates", () => {
    const outOfRangeGeoJson = JSON.stringify({
      type: "Polygon",
      coordinates: [
        [
          [-52.4415, -95],
          [-52.4338, -24.0125],
          [-52.4348, -24.0182],
        ],
      ],
    });

    expect(() => parseFieldGeoContent(outOfRangeGeoJson, "fora.geojson")).toThrow(
      /fora dos limites válidos/i,
    );
  });

  it("parses KML coordinates with spaces after commas", () => {
    const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <Placemark>
      <Polygon>
        <outerBoundaryIs>
          <LinearRing>
            <coordinates>
              -52.4415, -24.0118, 620
              -52.4338, -24.0125, 625
              -52.4348, -24.0182, 618
              -52.4415, -24.0118, 620
            </coordinates>
          </LinearRing>
        </outerBoundaryIs>
      </Polygon>
    </Placemark>
  </Document>
</kml>`;

    expect(parseFieldGeoContent(kml, "espacos.kml")).toEqual([
      [-24.0118, -52.4415],
      [-24.0125, -52.4338],
      [-24.0182, -52.4348],
    ]);
  });

  it("rejects degenerate polygons with collinear points or zero area", () => {
    const collinearGeoJson = JSON.stringify({
      type: "Polygon",
      coordinates: [
        [
          [-52.44, -24.01],
          [-52.43, -24.01],
          [-52.42, -24.01],
        ],
      ],
    });

    expect(() => parseFieldGeoContent(collinearGeoJson, "colinear.geojson")).toThrow(
      /área nula|colineares/i,
    );
  });
});
