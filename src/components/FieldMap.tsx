import { useEffect, useMemo, useRef, useState } from "react";
import {
  MapContainer,
  TileLayer,
  Polygon,
  Polyline,
  Circle,
  CircleMarker,
  Marker,
  Tooltip,
  useMap,
  useMapEvents,
} from "react-leaflet";
import { divIcon, type Polygon as LeafletPolygon } from "leaflet";
import {
  Search,
  LocateFixed,
  Navigation,
  Plus,
  Minus,
  Layers,
  LoaderCircle,
  Thermometer,
  CloudRain,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { INITIAL_CENTER, formatNumber, type Coordinate } from "@/lib/field";
import { getFieldLayerView, type FieldMapLayer } from "@/lib/field-layers";
import type { FieldAnalysis, FieldRequest } from "@/services/agroShieldApi";
import { getCampoMouraoWeather, type CurrentWeather } from "@/services/fieldWeather";
import { searchLocation } from "@/services/locationSearch";

interface Props {
  points: Coordinate[];
  onPointsChange: (points: Coordinate[]) => void;
  drawing: boolean;
  center: Coordinate;
  onCenterChange: (center: Coordinate) => void;
  layoutVersion: number;
  focusBounds: boolean;
  field: FieldRequest | null;
  analysis: FieldAnalysis | null;
  activeLayer: FieldMapLayer;
  showSearch: boolean;
  currentWeather: CurrentWeather | null;
  onWeatherChange: (weather: CurrentWeather | null) => void;
}

const gradients: [string, string, string][] = [
  ["agroshield-ndvi", "#047857", "#34D399"],
  ["agroshield-rain-heat-high", "#1E3A8A", "#EF4444"],
  ["agroshield-rain-heat-mid", "#0284C7", "#38BDF8"],
  ["agroshield-rain-heat-low", "#0EA5E9", "#BAE6FD"],
  ["agroshield-soil-moisture", "#1D4ED8", "#38BDF8"],
  ["agroshield-heat", "#EA580C", "#FCD34D"],
  ["agroshield-cover-low", "#B45309", "#FBBF24"],
  ["agroshield-cover-high", "#4D7C0F", "#BEF264"],
];

function MapBehavior({
  points,
  onPointsChange,
  drawing,
  center,
  onCenterChange,
  layoutVersion,
  focusBounds,
  onLocationError,
}: Props & { onLocationError: (message: string) => void }) {
  const map = useMap();
  const [zoom, setZoom] = useState(() => map.getZoom());
  const [locating, setLocating] = useState(false);
  const skipNextCenterZoomRef = useRef(false);
  const lastBoundsSignatureRef = useRef<{
    focusBounds: boolean;
    points: Coordinate[];
  } | null>(null);
  const minZoom = map.getMinZoom();
  const maxZoom = map.getMaxZoom();

  useEffect(() => {
    const win = window as unknown as { __agroMap?: unknown };
    win.__agroMap = map;
    return () => {
      delete win.__agroMap;
    };
  }, [map]);
  useEffect(() => {
    if (skipNextCenterZoomRef.current) {
      skipNextCenterZoomRef.current = false;
      return;
    }
    map.setView(center, 14, { animate: false });
    setZoom(14);
  }, [map, center]);
  useEffect(() => {
    if (drawing || points.length < 3) {
      lastBoundsSignatureRef.current = null;
      return;
    }
    const prev = lastBoundsSignatureRef.current;
    if (
      prev &&
      prev.focusBounds === focusBounds &&
      prev.points.length === points.length
    ) {
      let changedVertices = 0;
      for (let i = 0; i < points.length; i++) {
        if (
          prev.points[i]?.[0] !== points[i]?.[0] ||
          prev.points[i]?.[1] !== points[i]?.[1]
        ) {
          changedVertices += 1;
        }
      }
      if (changedVertices <= 1) {
        lastBoundsSignatureRef.current = { focusBounds, points };
        return;
      }
    }
    lastBoundsSignatureRef.current = { focusBounds, points };
    const isMobile = typeof window !== "undefined" && window.innerWidth < 768;
    const mapHeight = map.getSize().y;
    const mobileBottomPadding =
      isMobile && !focusBounds && mapHeight > 160
        ? Math.min(Math.round(mapHeight * 0.45), Math.max(24, mapHeight - 120))
        : 60;
    const boundsOptions =
      isMobile && !focusBounds
        ? {
            paddingTopLeft: [24, 72] as [number, number],
            paddingBottomRight: [24, mobileBottomPadding] as [number, number],
            maxZoom: 16,
          }
        : { padding: [60, 60] as [number, number], maxZoom: 16 };

    if (focusBounds) map.flyToBounds(points, { ...boundsOptions, duration: 1.25 });
    else map.fitBounds(points, { ...boundsOptions, animate: false });
  }, [map, points, drawing, focusBounds]);
  useEffect(() => {
    const container = map.getContainer();
    const resizeObserver = new ResizeObserver(() => map.invalidateSize({ pan: false }));
    resizeObserver.observe(container);
    return () => resizeObserver.disconnect();
  }, [map]);
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => map.invalidateSize({ pan: false }));
    return () => window.cancelAnimationFrame(frame);
  }, [map, layoutVersion]);
  useEffect(() => {
    const svg = map.getPanes().overlayPane.querySelector("svg");
    if (!svg) return;

    let defs = svg.querySelector("defs[data-agroshield-gradients]");
    if (!defs) {
      defs = document.createElementNS("http://www.w3.org/2000/svg", "defs");
      defs.setAttribute("data-agroshield-gradients", "true");
      svg.insertBefore(defs, svg.firstChild);
    }

    for (const [id, start, end] of gradients) {
      if (defs.querySelector(`#${id}`)) continue;
      const gradient = document.createElementNS("http://www.w3.org/2000/svg", "linearGradient");
      gradient.setAttribute("id", id);
      gradient.setAttribute("x1", "0%");
      gradient.setAttribute("y1", "0%");
      gradient.setAttribute("x2", "100%");
      gradient.setAttribute("y2", "100%");
      const stops: [string, string][] = [
        ["0%", start],
        ["100%", end],
      ];
      for (const [offset, color] of stops) {
        const stop = document.createElementNS("http://www.w3.org/2000/svg", "stop");
        stop.setAttribute("offset", offset);
        stop.setAttribute("stop-color", color);
        gradient.appendChild(stop);
      }
      defs.appendChild(gradient);
    }
  }, [map, points.length]);
  useMapEvents({
    click: (e) => {
      if (drawing) onPointsChange([...points, [e.latlng.lat, e.latlng.lng]]);
    },
    zoomend: () => {
      setZoom(map.getZoom());
    },
  });
  function handleLocateMe() {
    onLocationError("");
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      onLocationError("Geolocalização não é suportada neste navegador.");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLocating(false);
        const nextCenter: Coordinate = [
          position.coords.latitude,
          position.coords.longitude,
        ];
        skipNextCenterZoomRef.current = true;
        map.setView(nextCenter, 15, { animate: true });
        setZoom(15);
        onCenterChange(nextCenter);
      },
      (geoError) => {
        setLocating(false);
        if (geoError.code === 1) {
          onLocationError(
            "Permissão de localização negada. Ative o GPS no navegador ou busque pela cidade.",
          );
          return;
        }
        if (geoError.code === 2) {
          onLocationError("Não foi possível obter sua localização atual pelo GPS.");
          return;
        }
        if (geoError.code === 3) {
          onLocationError("Tempo esgotado ao obter sua localização. Tente novamente.");
          return;
        }
        onLocationError("Não foi possível acessar sua localização.");
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    );
  }

  return (
    <div className="map-zoom" role="group" aria-label="Controles de zoom e centralização do mapa">
      <Button
        type="button"
        variant="map"
        size="icon"
        aria-label="Aproximar mapa"
        title="Aproximar"
        disabled={zoom >= maxZoom}
        onClick={() => map.zoomIn()}
      >
        <Plus />
      </Button>
      <Button
        type="button"
        variant="map"
        size="icon"
        aria-label="Afastar mapa"
        title="Afastar"
        disabled={zoom <= minZoom}
        onClick={() => map.zoomOut()}
      >
        <Minus />
      </Button>
      <Button
        type="button"
        variant="map"
        size="icon"
        aria-label="Centralizar mapa em Campo Mourão"
        title="Centralizar em Campo Mourão"
        onClick={() => map.setView(INITIAL_CENTER, 14, { animate: false })}
      >
        <LocateFixed />
      </Button>
      <Button
        type="button"
        variant="map"
        size="icon"
        aria-label="Minha localização (GPS)"
        title="Minha localização (GPS)"
        disabled={locating}
        onClick={handleLocateMe}
      >
        {locating ? <LoaderCircle className="animate-spin" /> : <Navigation />}
      </Button>
    </div>
  );
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[character] ?? character;
  });
}

function FieldCentroidMarker({
  field,
  analysis,
  activeLayer,
  currentWeather,
}: {
  field: FieldRequest;
  analysis: FieldAnalysis;
  activeLayer: FieldMapLayer;
  currentWeather: CurrentWeather | null;
}) {
  const layerView = getFieldLayerView(analysis, activeLayer, currentWeather);
  const icon = useMemo(
    () =>
      divIcon({
        className: "field-center-icon",
        html: `<div class="field-center-card"><strong>Talhão selecionado</strong><span>${formatNumber(field.areaHectares)} ha · ${escapeHtml(field.crop)}</span><b>${escapeHtml(layerView.markerValue)}</b></div>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      }),
    [field.areaHectares, field.crop, layerView.markerValue],
  );

  return (
    <Marker
      position={[field.centroid.lat, field.centroid.lng]}
      icon={icon}
      interactive={false}
      keyboard={false}
    />
  );
}

export default function FieldMap(props: Props) {
  const { onWeatherChange } = props;
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState("");
  const [temperature, setTemperature] = useState<number | null>(null);
  const [precipitationToday, setPrecipitationToday] = useState<number | null>(null);
  const [temperatureTime, setTemperatureTime] = useState("");
  const [temperatureLoading, setTemperatureLoading] = useState(true);
  const [temperatureError, setTemperatureError] = useState(false);
  const layerView = props.analysis
    ? getFieldLayerView(props.analysis, props.activeLayer, props.currentWeather)
    : null;
  const polygonRef = useRef<LeafletPolygon | null>(null);
  const vertexIcon = useMemo(
    () =>
      divIcon({
        className: "field-vertex-handle",
        html: "",
        iconSize: [14, 14],
        iconAnchor: [7, 7],
      }),
    [],
  );
  const weatherLat = Number(
    (props.field?.centroid.lat ?? props.center[0]).toFixed(2),
  );
  const weatherLng = Number(
    (props.field?.centroid.lng ?? props.center[1]).toFixed(2),
  );

  useEffect(() => {
    let active = true;
    async function updateTemperature() {
      try {
        const current = await getCampoMouraoWeather(weatherLat, weatherLng);
        if (!active) return;
        setTemperature(current.temperatureC);
        setPrecipitationToday(current.precipitationTodayMm);
        setTemperatureTime(current.time);
        setTemperatureError(false);
        onWeatherChange(current);
      } catch {
        if (active) {
          setTemperatureError(true);
          onWeatherChange(null);
        }
      } finally {
        if (active) setTemperatureLoading(false);
      }
    }

    void updateTemperature();
    const interval = window.setInterval(() => void updateTemperature(), 15 * 60 * 1000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [onWeatherChange, weatherLat, weatherLng]);

  useEffect(() => {
    polygonRef.current
      ?.getElement()
      ?.classList.toggle("field-boundary-critical", Boolean(layerView?.critical));
  }, [layerView?.critical, props.points]);

  const [radarOn, setRadarOn] = useState(false);
  const [radarUrl, setRadarUrl] = useState<string | null>(null);

  async function toggleRadar() {
    if (radarOn) {
      setRadarOn(false);
      return;
    }
    setError("");
    setRadarOn(true);
    if (radarUrl) return;
    try {
      const res = await fetch("https://api.rainviewer.com/public/weather-maps.json", {
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) throw new Error("Radar HTTP error");
      const data = (await res.json()) as {
        host?: string;
        radar?: { past?: Array<{ path?: string }> };
      };
      const past = data?.radar?.past || [];
      const latest = past[past.length - 1]?.path;
      if (!data?.host || !latest) throw new Error("Radar unavailable");
      setRadarUrl(`${data.host}${latest}/256/{z}/{x}/{y}/2/1_1.png`);
    } catch {
      setRadarOn(false);
      setError("Não foi possível carregar o radar de chuva agora.");
    }
  }
  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (!query.trim()) return;
    setSearching(true);
    setError("");
    try {
      const location = await searchLocation(query.trim());
      if (!location) {
        setError("Local não encontrado. Tente cidade e estado.");
        return;
      }
      props.onCenterChange(location);
    } catch {
      setError("Serviços de localização indisponíveis. Você pode navegar pelo mapa.");
    } finally {
      setSearching(false);
    }
  }

  const boundaryOptions = layerView
    ? {
        className: "field-boundary",
        color: layerView.borderColor,
        fillColor: layerView.gradientId ? `url(#${layerView.gradientId})` : layerView.color,
        fillOpacity: 0.58,
        opacity: 1,
        weight: 3,
      }
    : { className: "field-boundary", color: "#A3E635", fillColor: "#84CC16", fillOpacity: 0.2 };

  return (
    <div className={`field-map ${props.drawing ? "is-drawing" : ""}`}>
      <MapContainer
        center={INITIAL_CENTER}
        zoom={14}
        zoomControl={false}
        className="leaflet-surface"
        doubleClickZoom={!props.drawing}
      >
        <TileLayer
          url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
          attribution="Tiles © Esri, Maxar, Earthstar Geographics"
        />
        <TileLayer url="https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}" />
        {(radarOn || props.activeLayer === "rain-heatmap") && radarUrl && (
          <TileLayer
            url={radarUrl}
            maxNativeZoom={7}
            maxZoom={18}
            opacity={props.activeLayer === "rain-heatmap" ? 0.65 : 0.55}
          />
        )}
        {props.activeLayer === "rain-heatmap" &&
          Array.isArray(props.analysis?.rainHeatmapGrid) &&
          props.analysis.rainHeatmapGrid
            .filter(
              (cell) =>
                Boolean(cell) &&
                Number.isFinite(cell.lat) &&
                Number.isFinite(cell.lng),
            )
            .map((cell) => {
            const color =
              cell.rain24hMm >= 45
                ? "#EF4444"
                : cell.rain24hMm >= 20
                  ? "#1D4ED8"
                  : cell.rain24hMm >= 5
                    ? "#0284C7"
                    : "#38BDF8";
            return (
              <Circle
                key={cell.label}
                center={[cell.lat, cell.lng]}
                radius={6500}
                pathOptions={{
                  color,
                  weight: 1,
                  opacity: 0.45,
                  fillColor: color,
                  fillOpacity: 0.24,
                }}
              >
                <Tooltip direction="top" opacity={0.95}>
                  <span>
                    {cell.label}: {cell.rain24hMm} mm
                    {typeof cell.pressureHpa === "number" ? ` · ${cell.pressureHpa} hPa` : ""}
                  </span>
                </Tooltip>
              </Circle>
            );
          })}
        {props.points.length >= 3 ? (
          <Polygon ref={polygonRef} positions={props.points} pathOptions={boundaryOptions} />
        ) : (
          <Polyline positions={props.points} pathOptions={{ className: "field-boundary" }} />
        )}
        {props.points.map((point, index) =>
          !props.analysis ? (
            <Marker
              key={`vertex-handle-${index}`}
              position={point}
              icon={vertexIcon}
              draggable={true}
              title={!props.drawing ? "Arraste para ajustar" : undefined}
              eventHandlers={{
                dragend: (e) => {
                  const latLng = e.target.getLatLng();
                  const nextPoints = props.points.map((pt, i) =>
                    i === index ? ([latLng.lat, latLng.lng] as Coordinate) : pt,
                  );
                  props.onPointsChange(nextPoints);
                },
              }}
            >
              {!props.drawing && <Tooltip direction="top">Arraste para ajustar</Tooltip>}
            </Marker>
          ) : (
            <CircleMarker
              key={`${point.join(",")}-${index}`}
              center={point}
              radius={5}
              pathOptions={{ className: "field-vertex" }}
            />
          ),
        )}
        {props.field && props.analysis && props.points.length >= 3 && (
          <FieldCentroidMarker
            field={props.field}
            analysis={props.analysis}
            activeLayer={props.activeLayer}
            currentWeather={props.currentWeather}
          />
        )}
        <MapBehavior {...props} onLocationError={setError} />
      </MapContainer>
      {props.showSearch && (
        <form className="map-search" onSubmit={search}>
          <Search size={18} />
          <input
            aria-label="Buscar cidade, fazenda ou lat, lng"
            placeholder="Buscar cidade, fazenda ou lat, lng"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <Button
            variant="ghost"
            size="icon"
            type="submit"
            aria-label="Buscar local"
            disabled={searching}
          >
            {searching ? <LoaderCircle className="animate-spin" /> : <Search />}
          </Button>
        </form>
      )}
      {error && (
        <div className="map-message" role="status">
          {error}
        </div>
      )}
      {props.drawing && (
        <div className="map-draw-message" role="status" aria-live="polite">
          {props.points.length === 0
            ? "Toque no mapa para marcar o 1º vértice do talhão"
            : props.points.length < 3
              ? `${props.points.length} ${props.points.length === 1 ? "vértice marcado" : "vértices marcados"} · faltam ${3 - props.points.length} para fechar o polígono`
              : `${props.points.length} vértices marcados · clique em "Concluir Talhão" para finalizar`}
        </div>
      )}
      <div className="map-layer">
        <Layers size={15} /> Satélite Esri
        <button
          type="button"
          aria-pressed={radarOn}
          aria-label={radarOn ? "Desativar radar de chuva" : "Ativar radar de chuva"}
          onClick={toggleRadar}
          style={{
            marginLeft: 8,
            padding: "2px 8px",
            borderRadius: 999,
            border: "1px solid rgba(255,255,255,0.28)",
            background: radarOn ? "#15803d" : "rgba(15,23,42,0.45)",
            color: "#fff",
            fontSize: "0.75rem",
            cursor: "pointer",
          }}
        >
          {radarOn ? "Radar ativo" : "Radar de chuva"}
        </button>
      </div>
      <div className="map-location">
        <span className="live-dot" />
        <span className="map-location-name">
          {props.analysis?.regionName
            ? props.analysis.regionName.replace(/\s*\(Brasil\)\s*$/i, "")
            : Math.abs(weatherLat - INITIAL_CENTER[0]) < 0.15 &&
                Math.abs(weatherLng - INITIAL_CENTER[1]) < 0.15
              ? "Campo Mourão, PR"
              : "Monitoramento regional"}
        </span>
        <span className="map-coordinates">
          {Math.abs(weatherLat).toFixed(2)}° {weatherLat <= 0 ? "S" : "N"} ·{" "}
          {Math.abs(weatherLng).toFixed(2)}° {weatherLng <= 0 ? "O" : "L"}
        </span>
        <span
          className="map-temperature"
          title={`Open-Meteo${temperatureTime ? ` · Atualizado às ${temperatureTime.slice(11, 16)}` : ""}${temperatureError ? " · Falha ao atualizar" : ""}`}
          aria-label={
            temperature === null
              ? "Temperatura atual indisponível"
              : `Temperatura atual em ${
                  props.analysis?.regionName
                    ? props.analysis.regionName.replace(/\s*\(Brasil\)\s*$/i, "")
                    : Math.abs(weatherLat - INITIAL_CENTER[0]) < 0.15 &&
                        Math.abs(weatherLng - INITIAL_CENTER[1]) < 0.15
                      ? "Campo Mourão, PR"
                      : "Monitoramento regional"
                }: ${temperature.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} graus Celsius`
          }
        >
          <Thermometer size={13} aria-hidden="true" />
          {temperature !== null
            ? `${temperature.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}°C ${temperatureError ? "última leitura" : "agora"}`
            : temperatureLoading
              ? "Carregando temperatura"
              : "Temperatura indisponível"}
        </span>
        <span
          className="map-precipitation"
          title={`Acumulado estimado pela Open-Meteo até ${temperatureTime.slice(11, 16) || "agora"}; não é leitura de pluviômetro${temperatureError ? " · Falha ao atualizar" : ""}`}
          aria-label={
            precipitationToday === null
              ? "Precipitação de hoje indisponível"
              : `Precipitação estimada acumulada hoje: ${precipitationToday.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} milímetros`
          }
        >
          <CloudRain size={13} aria-hidden="true" />
          {precipitationToday !== null
            ? `${precipitationToday.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mm hoje est.`
            : temperatureLoading
              ? "Carregando chuva"
              : "Chuva indisponível"}
        </span>
      </div>
    </div>
  );
}
