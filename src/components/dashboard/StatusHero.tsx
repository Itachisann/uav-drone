import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import { LiquidGlassButton } from '@/components/ui/LiquidGlassButton';
import {
  useWeatherVisual,
  WeatherCardEdge,
} from '@/components/ui/WeatherSkyBackground';
import {
  formatCoords,
  type FlightStatus,
  type FlightVerdict,
  type GeoPoint,
  type ModelConfidence,
  type WeatherModelId,
} from '@/domain';
import { RADIUS, SPACING, STATUS_COLORS, TYPOGRAPHY } from '@/theme';

const STATUS_META: Record<
  FlightStatus,
  { title: string; subtitle: string; symbol: SFSymbol }
> = {
  GO: {
    title: 'CONSIGLIATO',
    subtitle: 'Condizioni meteo entro le soglie del drone',
    symbol: 'checkmark.seal.fill',
  },
  CAUTION: {
    title: 'ATTENZIONE',
    subtitle: 'Valuta i parametri segnalati prima del decollo',
    symbol: 'exclamationmark.triangle.fill',
  },
  NO_GO: {
    title: 'SCONSIGLIATO',
    subtitle: 'Una o più soglie di sicurezza sono superate',
    symbol: 'xmark.octagon.fill',
  },
};

interface StatusHeroProps {
  verdict: FlightVerdict;
  location: GeoPoint;
  droneName: string;
  modelSource: WeatherModelId;
  confidence?: ModelConfidence | null;
  onPressLocation: () => void;
  onPressDrone?: () => void;
}

export function StatusHero({
  verdict,
  location,
  droneName,
  confidence,
  onPressLocation,
  onPressDrone,
}: StatusHeroProps) {
  const weather = useWeatherVisual();
  const hasEdgePrecip =
    weather != null &&
    (weather.kind === 'rain' || weather.kind === 'storm' || weather.kind === 'snow');
  const palette = STATUS_COLORS[verdict.status];
  const meta = STATUS_META[verdict.status];
  const nightAdvisory = verdict.checks.find((c) => c.key === 'daylight');
  const confLabel =
    confidence == null
      ? null
      : confidence.level === 'HIGH'
        ? `Confidenza Alta (±${Math.round(confidence.spreadKmh)} km/h)`
        : confidence.level === 'MEDIUM'
          ? `Confidenza Media (±${Math.round(confidence.spreadKmh)} km/h)`
          : `Modelli discordi (±${Math.round(confidence.spreadKmh)} km/h)`;

  const heroCard = (
    <LinearGradient
      colors={palette.gradient}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={styles.card}
    >
      <View style={styles.topRow}>
        <LiquidGlassButton
          onPress={onPressLocation}
          variant="subtle"
          effect="clear"
          borderRadius={RADIUS.pill}
          contentStyle={styles.locationPill}
        >
          <SymbolView name="location.fill" size={13} tintColor="#FFFFFF" />
          <Text style={styles.locationText} numberOfLines={1}>
            {location.label || formatCoords(location, 3)}
          </Text>
          <SymbolView name="chevron.down" size={11} tintColor="rgba(255,255,255,0.8)" />
        </LiquidGlassButton>
      </View>

      <View style={styles.mainRow}>
        <SymbolView name={meta.symbol} size={42} tintColor="#FFFFFF" />
        <View style={styles.mainText}>
          <Text style={styles.title}>{meta.title}</Text>
          <Text style={styles.subtitle}>{meta.subtitle}</Text>
        </View>
      </View>

      {(verdict.blocking.length > 0 || nightAdvisory) && (
        <View style={styles.reasonsBox}>
          {verdict.blocking.slice(0, 3).map((item) => (
            <View key={item.key} style={styles.reasonRow}>
              <View style={styles.reasonDot} />
              <Text style={styles.reasonText}>{item.message}</Text>
            </View>
          ))}
          {nightAdvisory && (
            <View style={styles.reasonRow}>
              <SymbolView name="moon.stars.fill" size={12} tintColor="#FFD60A" />
              <Text style={styles.reasonText}>{nightAdvisory.message}</Text>
            </View>
          )}
        </View>
      )}

      <View style={styles.footerRow}>
        <LiquidGlassButton
          onPress={onPressDrone}
          variant="subtle"
          effect="clear"
          borderRadius={RADIUS.pill}
          contentStyle={styles.footerBadge}
        >
          <SymbolView name="airplane" size={12} tintColor="rgba(255,255,255,0.85)" />
          <Text style={styles.footerText}>{droneName}</Text>
          <SymbolView
            name="chevron.right"
            size={10}
            tintColor="rgba(255,255,255,0.7)"
          />
        </LiquidGlassButton>
        <Text style={styles.footerText}>
          {confLabel ?? `Quota ${verdict.altitude} m AGL`}
        </Text>
      </View>
    </LinearGradient>
  );

  if (!hasEdgePrecip || !weather) {
    return heroCard;
  }

  return (
    <View style={styles.edgeWrap}>
      {heroCard}
      <WeatherCardEdge
        kind={weather.kind}
        intensity={weather.intensity}
        windX={weather.windX}
        gustFactor={weather.gustFactor}
        paused={weather.paused}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  edgeWrap: {
    width: '100%',
    overflow: 'visible',
  },
  card: {
    borderRadius: RADIUS.lg,
    padding: SPACING.lg,
    gap: SPACING.md,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  locationPill: {
    gap: 6,
    paddingHorizontal: SPACING.md,
    paddingVertical: 6,
    maxWidth: '100%',
  },
  locationText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
    flexShrink: 1,
  },
  mainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    marginVertical: SPACING.xs,
  },
  mainText: {
    flex: 1,
    gap: 2,
  },
  title: {
    ...TYPOGRAPHY.heroTitle,
    color: '#FFFFFF',
  },
  subtitle: {
    ...TYPOGRAPHY.caption,
    color: 'rgba(255,255,255,0.88)',
  },
  reasonsBox: {
    backgroundColor: 'rgba(0,0,0,0.22)',
    borderRadius: RADIUS.md,
    padding: SPACING.md,
    gap: 6,
  },
  reasonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  reasonDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#FFFFFF',
  },
  reasonText: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '500',
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: SPACING.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.22)',
  },
  footerBadge: {
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  footerText: {
    color: 'rgba(255,255,255,0.85)',
    fontSize: 12,
    fontWeight: '600',
  },
});
