/**
 * buildDesktopRailItems — Builds the six labelled ControlRail groups for
 * desktop RouteBuilder2 (filtering bike-only panels when sport === 'running').
 */

import type { ComponentProps, ReactNode } from 'react';
import { Box } from '@mantine/core';
import {
  Barbell,
  CalendarDots,
  CloudSun,
  Compass,
  FolderOpen,
  ForkKnife,
  MagnifyingGlass,
  MapPin,
  MapTrifold,
  Path,
  Signpost,
  SlidersHorizontal,
  Stack as StackIcon,
} from '@phosphor-icons/react';
import {
  FuelPanel,
  GradientLegend,
  LayerToggles,
  LocationSearch,
  RaceDetailsCard,
  RB2,
  RouteActionsPanel,
  SurfaceSummaryBar,
  TrafficStressLegend,
  UnitsToggle,
  WaypointListPanel,
  WeatherPanel,
  WindLegend,
  WorkoutPickerPanel,
  type LayerVisibilityState,
  type RailItem,
} from './index';
import { CuesPanel } from './CuesPanel';
import BikeInfrastructureLegend from '../../../components/BikeInfrastructureLegend.jsx';
import { RIDE_ONLY_RAIL_IDS, withoutRailPanels } from './RouteBuilderHints';
import type { Coordinate } from '../../../types/geo';
import type { RouteCue as RouteCueType } from '../../../utils/routeCues';
import type { UseRouteAnalysisReturn, UseRoutePersistenceReturn, UseRouteWeatherReturn } from '../../../hooks/route-builder';
import type { UseRouteSurfaceReturn } from '../../../hooks/route-builder/useRouteSurface';
import type { UseRouteStressReturn } from '../../../hooks/route-builder/useRouteStress';
import type { UseRouteComfortReturn } from '../../../hooks/route-builder/useRouteComfort';
import type { UseWindPlannerReturn } from '../../../hooks/route-builder/useWindPlanner';

export interface BuildDesktopRailParams {
  visibility: LayerVisibilityState;
  onVisibilityToggle: (key: keyof LayerVisibilityState, next: boolean) => void;
  onPoiLayerToggle: (layer: Parameters<UseRouteAnalysisReturn['togglePOILayer']>[0]) => void;
  activePoiLayers: UseRouteAnalysisReturn['activeLayers'];
  hasRideHistory: boolean;
  isGuest: boolean;
  hasWorkout: boolean;
  sport: 'cycling' | 'running';
  isRun: boolean;
  hasRoute: boolean;
  isImperial: boolean;
  onUnitsChange: (imperial: boolean) => void;
  comfort: UseRouteComfortReturn;
  stressResult: UseRouteStressReturn['result'];
  surface: UseRouteSurfaceReturn;
  weather: UseRouteWeatherReturn;
  windPlanner: UseWindPlannerReturn;
  viewportCenter: Coordinate | null;
  onFlyTo: ComponentProps<typeof LocationSearch>['onFlyTo'];
  discoverPanel: ReactNode;
  plannedWorkouts: ComponentProps<typeof WorkoutPickerPanel>['plannedWorkouts'];
  pickedWorkoutId: string | null;
  onSelectWorkout: ComponentProps<typeof WorkoutPickerPanel>['onSelect'];
  onClearWorkout: () => void;
  waypointsForMap: ComponentProps<typeof WaypointListPanel>['waypoints'];
  onRemoveWaypoint: (idx: number) => void;
  onReorderWaypoints: (from: number, to: number) => void;
  routeCues: RouteCueType[] | null;
  stageDaysCount: number;
  stageNode: ReactNode;
  routeStats: { duration_s?: number; elevation_gain_m?: number } | null;
  raceDayGuideNode: ReactNode;
  roadPrefsNode: ReactNode;
  persistence: UseRoutePersistenceReturn;
  routeName: string;
  routeDescription: string;
  onSaved: (id: string) => void;
  onLoaded: (id: string) => void;
  onImported: (coords: Coordinate[]) => void;
  openSaveSignal: number;
  onSaveSignalConsumed: () => void;
  onAddToCollection: (route: { id: string; name: string }) => void;
}

export function buildDesktopRailItems(p: BuildDesktopRailParams): RailItem[] {
  const activeLayerCount =
    (p.visibility.surface ? 1 : 0) +
    (p.visibility.stress ? 1 : 0) +
    (p.visibility.gradient ? 1 : 0) +
    (p.visibility.wind ? 1 : 0) +
    (p.visibility.bikeInfra ? 1 : 0) +
    (p.visibility.familiar ? 1 : 0) +
    (p.visibility.poi ? 1 : 0);

  const railItems: RailItem[] = [
    {
      id: 'layers',
      label: 'Layers',
      icon: <StackIcon size={20} weight="duotone" />,
      badge: activeLayerCount,
      panel: (
        <>
          <LayerToggles
            visibility={p.visibility}
            onToggle={p.onVisibilityToggle}
            onPoiLayerToggle={p.onPoiLayerToggle}
            activePoiLayers={p.activePoiLayers}
            isMobile
            defaultExpanded
            hasRideHistory={p.hasRideHistory}
            isGuest={p.isGuest}
            hasWorkout={p.hasWorkout}
            sport={p.sport}
          />
          {p.visibility.gradient && p.hasRoute && (
            <Box style={{ marginTop: 10 }}>
              <GradientLegend isMobile />
            </Box>
          )}
          {p.visibility.stress && p.hasRoute && (
            <Box style={{ marginTop: 10 }}>
              <TrafficStressLegend
                comfortValidation={p.isRun ? undefined : p.comfort.validation}
                summary={p.stressResult?.summary ?? null}
                isImperial={p.isImperial}
                isMobile
              />
            </Box>
          )}
          {p.visibility.surface && p.hasRoute && (
            <Box style={{ marginTop: 10 }}>
              <SurfaceSummaryBar result={p.surface.result} status={p.surface.status} isMobile />
            </Box>
          )}
          {p.visibility.wind && p.hasRoute && (
            <Box style={{ marginTop: 10 }}>
              <WindLegend weather={p.weather} isMobile />
            </Box>
          )}
          {p.visibility.bikeInfra && (
            <Box style={{ marginTop: 10 }}>
              <BikeInfrastructureLegend visible />
            </Box>
          )}
          {/* Units moved here from the edit bar's ⋯ menu (2026-12). */}
          <Box style={{ marginTop: 14, paddingTop: 10, borderTop: `1px solid ${RB2.border}` }}>
            <UnitsToggle imperial={p.isImperial} onChange={p.onUnitsChange} />
          </Box>
        </>
      ),
    },
    {
      id: 'plan',
      label: 'Plan',
      icon: <MapTrifold size={20} weight="duotone" />,
      badge: p.hasWorkout ? 1 : 0,
      children: [
        {
          id: 'search',
          label: 'Search',
          icon: <MagnifyingGlass size={20} weight="duotone" />,
          panel: <LocationSearch onFlyTo={p.onFlyTo} proximity={p.viewportCenter} />,
        },
        {
          id: 'discover',
          label: 'Discover',
          icon: <Compass size={20} weight="duotone" />,
          panel: p.discoverPanel,
        },
        {
          id: 'workout',
          label: 'Workout',
          icon: <Barbell size={20} weight="duotone" />,
          badge: p.hasWorkout ? 1 : 0,
          panel: (
            <WorkoutPickerPanel
              plannedWorkouts={p.plannedWorkouts}
              selectedWorkoutId={p.pickedWorkoutId}
              onSelect={p.onSelectWorkout}
              onClear={p.onClearWorkout}
            />
          ),
        },
      ],
    },
    {
      id: 'route',
      label: 'Route',
      icon: <Path size={20} weight="duotone" />,
      children: [
        {
          id: 'waypoints',
          label: 'Waypoints',
          icon: <MapPin size={20} weight="duotone" />,
          disabled: !p.hasRoute,
          badge: p.waypointsForMap.length,
          panel: (
            <WaypointListPanel
              waypoints={p.waypointsForMap}
              onRemove={p.onRemoveWaypoint}
              onReorder={p.onReorderWaypoints}
              isMobile
            />
          ),
        },
        {
          id: 'cues',
          label: 'Cues',
          icon: <Signpost size={20} weight="duotone" />,
          disabled: !p.hasRoute,
          panel: <CuesPanel cues={p.routeCues} isImperial={p.isImperial} />,
        },
        {
          id: 'days',
          label: 'Days',
          icon: <CalendarDots size={20} weight="duotone" />,
          badge: p.stageDaysCount > 1 ? p.stageDaysCount : undefined,
          panel: p.stageNode,
        },
      ],
    },
    {
      id: 'rideday',
      label: p.isRun ? 'Run day' : 'Ride day',
      icon: <CloudSun size={20} weight="duotone" />,
      children: [
        {
          id: 'weather',
          label: 'Weather',
          icon: <CloudSun size={20} weight="duotone" />,
          disabled: !p.hasRoute,
          panel: (
            <WeatherPanel
              weather={p.weather}
              isImperial={p.isImperial}
              windPlanner={p.isRun ? null : p.windPlanner}
            />
          ),
        },
        {
          id: 'fuel',
          label: 'Fuel',
          icon: <ForkKnife size={20} weight="duotone" />,
          disabled: !p.hasRoute,
          panel: (
            <>
              <FuelPanel
                durationMinutes={(p.routeStats?.duration_s ?? 0) / 60}
                elevationGainMeters={p.routeStats?.elevation_gain_m ?? 0}
                weather={p.weather.weather}
                isImperial={p.isImperial}
              />
              <Box style={{ marginTop: 12 }}>
                <RaceDetailsCard />
              </Box>
              {p.raceDayGuideNode && <Box style={{ marginTop: 12 }}>{p.raceDayGuideNode}</Box>}
            </>
          ),
        },
      ],
    },
    {
      id: 'roadprefs',
      label: 'Road prefs',
      icon: <SlidersHorizontal size={20} weight="duotone" />,
      panel: p.roadPrefsNode,
    },
    {
      // Always enabled: Load and Import GPX are entry points that work with
      // no current route (Save/Export disable themselves inside the panel).
      id: 'routes',
      label: 'Routes',
      icon: <FolderOpen size={20} weight="duotone" />,
      panel: (
        <RouteActionsPanel
          persistence={p.persistence}
          defaultName={p.routeName}
          defaultDescription={p.routeDescription}
          hasRoute={p.hasRoute}
          onSaved={p.onSaved}
          onLoaded={p.onLoaded}
          onImported={p.onImported}
          openSaveSignal={p.openSaveSignal}
          onSaveSignalConsumed={p.onSaveSignalConsumed}
          isMobile
          comfortPasses={!!p.comfort.validation?.passes}
          onAddToCollection={p.onAddToCollection}
        />
      ),
    },
  ];

  return p.isRun ? withoutRailPanels(railItems, RIDE_ONLY_RAIL_IDS) : railItems;
}
