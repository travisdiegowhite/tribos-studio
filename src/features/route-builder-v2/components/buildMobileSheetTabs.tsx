/**
 * buildMobileSheetTabs — Builds the four MobileControlSheet tabs (Build/Discover,
 * Layers, Route, Chat) for mobile RouteBuilder2.
 */

import type { ComponentProps, ReactNode, RefObject } from 'react';
import { Box, SegmentedControl, Text } from '@mantine/core';
import {
  ChatCircleDots,
  Path,
  PencilSimpleLine,
  Stack as StackIcon,
} from '@phosphor-icons/react';
import {
  ChatBody,
  ElevationPanel,
  FormPanel,
  FuelPanel,
  GradientLegend,
  LayerToggles,
  LocationSearch,
  PersonaDropdown,
  personaDisplayName,
  RaceDetailsCard,
  RB2,
  RB2_FONT,
  RouteActionsPanel,
  StatsOverlay,
  SurfaceSummaryBar,
  TrafficStressLegend,
  WeatherPanel,
  WindLegend,
  WorkoutOverlayLegend,
  WorkoutPickerPanel,
  type FormPanelHandle,
  type LayerVisibilityState,
  type MobileSheetTab,
} from './index';
import { CuesPanel } from './CuesPanel';
import BikeInfrastructureLegend from '../../../components/BikeInfrastructureLegend.jsx';
import { EXAMPLE_PHRASES, QUICK_EDIT_CHIPS, type ChatAction, type ChatMessage, type ChatPhase } from '../chat';
import { setElevationHoverKm } from '../state/elevationHoverStore';
import type { Coordinate } from '../../../types/geo';
import type { RouteCue as RouteCueType } from '../../../utils/routeCues';
import type { PersonaId } from '../../../types/checkIn';
import type {
  UseAIGenerationReturn,
  UseRouteAnalysisReturn,
  UseRoutePersistenceReturn,
  UseRouteWeatherReturn,
  UseUserLocationReturn,
} from '../../../hooks/route-builder';
import type { UseRouteSurfaceReturn } from '../../../hooks/route-builder/useRouteSurface';
import type { UseRouteStressReturn } from '../../../hooks/route-builder/useRouteStress';
import type { UseRouteComfortReturn } from '../../../hooks/route-builder/useRouteComfort';
import type { UseWindPlannerReturn } from '../../../hooks/route-builder/useWindPlanner';
import type { GenerateFormSeed } from './useGenerateForm';
import type { WorkoutCue } from '../overlay/intervalOverlay';

export interface BuildMobileSheetTabsParams {
  mobileTab: string | null;
  onMobileTabChange: (tab: string) => void;
  limitsMissNode: ReactNode;
  limitsResultNode: ReactNode;
  comfortNode: ReactNode;
  stageNode: ReactNode;
  quickLoopNode: ReactNode;
  roadPrefsNode: ReactNode;
  raceDayGuideNode: ReactNode;
  discoverPanel: ReactNode;
  viewportCenter: Coordinate | null;
  onFlyTo: ComponentProps<typeof LocationSearch>['onFlyTo'];
  formPanelRef: RefObject<FormPanelHandle | null>;
  pickedWorkoutId: string | null;
  seedNonce: number;
  generation: UseAIGenerationReturn;
  userLocation: UseUserLocationReturn;
  isImperial: boolean;
  formSeed: GenerateFormSeed | undefined;
  hasWorkout: boolean;
  arrivalChoseNew: boolean;
  hasRouteForChat: boolean;
  routeProfile: string;
  plannedWorkouts: ComponentProps<typeof WorkoutPickerPanel>['plannedWorkouts'];
  onSelectWorkout: ComponentProps<typeof WorkoutPickerPanel>['onSelect'];
  onClearWorkout: () => void;
  isRun: boolean;
  sport: 'cycling' | 'running';
  visibility: LayerVisibilityState;
  onVisibilityToggle: (key: keyof LayerVisibilityState, next: boolean) => void;
  onPoiLayerToggle: (layer: Parameters<UseRouteAnalysisReturn['togglePOILayer']>[0]) => void;
  analysis: UseRouteAnalysisReturn;
  hasRideHistory: boolean;
  isGuest: boolean;
  workoutName: string | null;
  visibleCues: WorkoutCue[] | null;
  workoutIsInferred: boolean;
  attachedWorkoutName: string | null;
  hasRoute: boolean;
  comfort: UseRouteComfortReturn;
  stressResult: UseRouteStressReturn['result'];
  surface: UseRouteSurfaceReturn;
  weather: UseRouteWeatherReturn;
  windPlanner: UseWindPlannerReturn;
  shownStats: unknown;
  statsCardProps: ComponentProps<typeof StatsOverlay>;
  onSelectClimb: ComponentProps<typeof ElevationPanel>['onSelectClimb'];
  onSelectRange: ComponentProps<typeof ElevationPanel>['onSelectRange'];
  onInspectKm: (km: number) => void;
  stageBands: ComponentProps<typeof ElevationPanel>['bands'];
  persistence: UseRoutePersistenceReturn;
  routeName: string;
  routeDescription: string;
  onSaved: (id: string) => void;
  onLoaded: (id: string) => void;
  onImported: (coords: Coordinate[]) => void;
  openSaveSignal: number;
  onSaveSignalConsumed: () => void;
  onAddToCollection: (route: { id: string; name: string }) => void;
  routeStats: { duration_s?: number; elevation_gain_m?: number } | null;
  routeCues: RouteCueType[] | null;
  chatUnread: number;
  persona: PersonaId;
  onPersonaChange: ComponentProps<typeof PersonaDropdown>['onChange'];
  chatMessages: ChatMessage[];
  chatIsProcessing: boolean;
  chatShowAfterRefuseHint: boolean;
  chatHydrated: boolean;
  onChatSubmit: (text: string) => void;
  onSelectRouteOption: ComponentProps<typeof ChatBody>['onSelectOption'];
  planAware: boolean;
  onPlanAwareChange: (next: boolean) => void;
  chatPhase: ChatPhase | null;
  onChatAction: (messageId: string, action: ChatAction) => void;
}

export function buildMobileSheetTabs(p: BuildMobileSheetTabsParams): MobileSheetTab[] {
  const activeLayerCount =
    (p.visibility.surface ? 1 : 0) +
    (p.visibility.stress ? 1 : 0) +
    (p.visibility.gradient ? 1 : 0) +
    (p.visibility.wind ? 1 : 0) +
    (p.visibility.bikeInfra ? 1 : 0) +
    (p.visibility.familiar ? 1 : 0) +
    (p.visibility.poi ? 1 : 0);

  const cardStyle = {
    backgroundColor: RB2.cardBg,
    border: `1px solid ${RB2.border}`,
    padding: '10px 12px',
    boxShadow: RB2.shadowCard,
  };

  // Build and Discover share a tab: a switch in the sheet header moves between
  // planning a new route and picking an existing one.
  const buildSwitch = (
    <SegmentedControl
      data-testid="rb2-mobile-build-switch"
      size="xs"
      radius={0}
      value={p.mobileTab === 'discover' ? 'discover' : 'build'}
      onChange={(v) => p.onMobileTabChange(v)}
      data={[
        { value: 'build', label: 'New' },
        { value: 'discover', label: 'Discover' },
      ]}
    />
  );

  return [
    {
      id: 'build',
      label: 'Build',
      icon: <PencilSimpleLine size={18} />,
      headerExtra: buildSwitch,
      content: (
        <>
          {p.limitsMissNode && <Box style={cardStyle}>{p.limitsMissNode}</Box>}
          <Box style={cardStyle}>
            <LocationSearch onFlyTo={p.onFlyTo} proximity={p.viewportCenter} />
          </Box>
          <FormPanel
            key={`form-${p.pickedWorkoutId ?? 'none'}-${p.seedNonce}`}
            ref={p.formPanelRef}
            generation={p.generation}
            defaultStart={p.userLocation.coord}
            locationStatus={p.userLocation.status}
            viewportCenter={p.viewportCenter}
            isMobile
            isImperial={p.isImperial}
            formSeed={p.formSeed}
            defaultExpanded={p.hasWorkout || p.arrivalChoseNew}
            activeRouteProfile={p.hasRouteForChat ? p.routeProfile : null}
            quickLoop={p.quickLoopNode}
          />
          <Box style={cardStyle}>
            <WorkoutPickerPanel
              plannedWorkouts={p.plannedWorkouts}
              selectedWorkoutId={p.pickedWorkoutId}
              onSelect={p.onSelectWorkout}
              onClear={p.onClearWorkout}
              isMobile
            />
          </Box>
          {!p.isRun && <Box style={cardStyle}>{p.roadPrefsNode}</Box>}
        </>
      ),
    },
    {
      id: 'discover',
      parentId: 'build',
      label: 'Build',
      headerExtra: buildSwitch,
      content: p.discoverPanel,
    },
    {
      id: 'layers',
      label: 'Layers',
      icon: <StackIcon size={18} weight="duotone" />,
      badge: activeLayerCount,
      // Half height: the map stays in view to show what a toggle did.
      size: 'half',
      content: (
        <>
          <LayerToggles
            visibility={p.visibility}
            onToggle={p.onVisibilityToggle}
            onPoiLayerToggle={p.onPoiLayerToggle}
            activePoiLayers={p.analysis.activeLayers}
            isMobile
            hideHeader
            hasRideHistory={p.hasRideHistory}
            isGuest={p.isGuest}
            hasWorkout={p.hasWorkout}
            sport={p.sport}
          />
          {p.hasWorkout && (
            <WorkoutOverlayLegend
              workoutName={p.workoutName}
              cues={p.visibleCues}
              shapedAs={p.workoutIsInferred ? p.attachedWorkoutName : null}
              isMobile
            />
          )}
          {p.visibility.gradient && p.hasRoute && <GradientLegend isMobile />}
          {p.visibility.stress && p.hasRoute && (
            <TrafficStressLegend
              comfortValidation={p.isRun ? undefined : p.comfort.validation}
              summary={p.stressResult?.summary ?? null}
              isImperial={p.isImperial}
              isMobile
            />
          )}
          {p.visibility.surface && p.hasRoute && (
            <SurfaceSummaryBar result={p.surface.result} status={p.surface.status} isMobile />
          )}
          {p.visibility.wind && p.hasRoute && <WindLegend weather={p.weather} isMobile />}
          {p.visibility.bikeInfra && <BikeInfrastructureLegend visible />}
        </>
      ),
    },
    {
      // Everything about the route on the map: the full stats card, the
      // climb profile, checks, save/export, then the ride-day planning.
      id: 'route',
      label: 'Route',
      icon: <Path size={18} />,
      content: (
        <>
          {p.shownStats && <StatsOverlay {...p.statsCardProps} />}
          {p.hasRoute && (
            <ElevationPanel
              profile={p.analysis.elevationProfile}
              isMobile
              onHoverKm={setElevationHoverKm}
              isImperial={p.isImperial}
              cues={p.visibleCues}
              onSelectClimb={p.onSelectClimb}
              onSelectRange={p.onSelectRange}
              onInspectKm={p.onInspectKm}
              bands={p.stageBands}
            />
          )}
          {p.hasRoute && p.limitsResultNode && <Box style={cardStyle}>{p.limitsResultNode}</Box>}
          {p.comfortNode && <Box style={cardStyle}>{p.comfortNode}</Box>}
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
          {p.hasRoute ? (
            <>
              <Box style={cardStyle}>
                <WeatherPanel
                  weather={p.weather}
                  isImperial={p.isImperial}
                  windPlanner={p.isRun ? null : p.windPlanner}
                />
              </Box>
              {!p.isRun && (
                <Box style={cardStyle}>
                  <FuelPanel
                    durationMinutes={(p.routeStats?.duration_s ?? 0) / 60}
                    elevationGainMeters={p.routeStats?.elevation_gain_m ?? 0}
                    weather={p.weather.weather}
                    isImperial={p.isImperial}
                  />
                </Box>
              )}
              {!!p.routeCues?.length && (
                <Box style={cardStyle}>
                  <CuesPanel cues={p.routeCues} isImperial={p.isImperial} />
                </Box>
              )}
              {!p.isRun && <Box style={cardStyle}>{p.stageNode}</Box>}
              <Box style={cardStyle}>
                <RaceDetailsCard />
              </Box>
              {p.raceDayGuideNode && <Box style={cardStyle}>{p.raceDayGuideNode}</Box>}
            </>
          ) : (
            <Text
              style={{
                fontFamily: RB2_FONT.body,
                fontSize: 13,
                color: RB2.textTertiary,
                textAlign: 'center',
                padding: '16px 8px',
              }}
            >
              {p.isRun
                ? 'Build a route to see its climbs and weather.'
                : 'Build a route to see its climbs, weather and fueling.'}
            </Text>
          )}
        </>
      ),
    },
    {
      id: 'chat',
      label: 'Chat',
      icon: <ChatCircleDots size={18} />,
      badge: p.chatUnread,
      fillContent: true,
      // The coach's voice is a chat setting, so its picker lives here rather
      // than taking half of the edit row over the map.
      headerExtra: <PersonaDropdown persona={p.persona} onChange={p.onPersonaChange} compact />,
      content: (
        <ChatBody
          fillHeight
          compact
          messages={p.chatMessages}
          isProcessing={p.chatIsProcessing}
          exampleHint={EXAMPLE_PHRASES}
          showAfterRefuseHint={p.chatShowAfterRefuseHint}
          onSubmit={p.onChatSubmit}
          onSelectOption={p.onSelectRouteOption}
          isImperial={p.isImperial}
          planAware={p.planAware}
          onPlanAwareChange={p.onPlanAwareChange}
          personaName={personaDisplayName(p.persona)}
          processingPhase={p.chatPhase}
          quickActions={p.hasRouteForChat ? QUICK_EDIT_CHIPS : undefined}
          onRetry={p.onChatSubmit}
          onAction={p.onChatAction}
          hydrated={p.chatHydrated}
        />
      ),
    },
  ];
}
