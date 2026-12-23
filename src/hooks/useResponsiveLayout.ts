import { useMemo } from 'react';
import { useWindowDimensions } from 'react-native';
import { SPACING } from '@/theme';

export interface ResponsiveLayout {
  width: number;
  height: number;
  isLandscape: boolean;
  /** iPhone rotated horizontally (wide width, short height < 520pt) */
  isCompactLandscape: boolean;
  /** True iPad / tablet where shortest side >= 600pt */
  isRealTablet: boolean;
  /** iPhone Portrait or iPad Slide Over (< 680pt) */
  isCompact: boolean;
  /** iPad Portrait / Split View / iPhone Landscape (>= 680pt) */
  isTablet: boolean;
  /** iPad Landscape / 12.9"-13" Pro (>= 1000pt) */
  isWide: boolean;
  /** Centered max content width for Dashboard & Forecast */
  contentMaxWidth: number | undefined;
  /** Centered max content width for Settings & form lists (iPadOS readable width) */
  readingMaxWidth: number | undefined;
  /** Horizontal page padding */
  horizontalPadding: number;
  /** Number of columns in MetricGrid (2 on iPhone, 4 on iPad) */
  metricColumns: 2 | 4;
  /** Whether paired cards should sit side-by-side */
  useTwoColumnCards: boolean;
  /** Max width for the floating bottom telemetry card on Map */
  mapCardMaxWidth: number | undefined;
  /** Max width for floating Liquid Glass sheets on Map */
  sheetMaxWidth: number | undefined;
}

/**
 * Reactive iOS/iPadOS layout hook powered by `useWindowDimensions`.
 * Automatically adapts to iPhone, iPad Portrait/Landscape, Split View, and Stage Manager.
 */
export function useResponsiveLayout(): ResponsiveLayout {
  const { width, height } = useWindowDimensions();

  return useMemo(() => {
    const isLandscape = width > height;
    const isCompactLandscape = isLandscape && height < 520;
    const isRealTablet = Math.min(width, height) >= 600;
    const isTablet = width >= 680;
    const isWide = width >= 1000;
    const isCompact = !isTablet;

    return {
      width,
      height,
      isLandscape,
      isCompactLandscape,
      isRealTablet,
      isCompact,
      isTablet,
      isWide,
      contentMaxWidth: isWide ? 980 : isTablet ? 760 : undefined,
      readingMaxWidth: isTablet ? 700 : undefined,
      horizontalPadding: isWide ? 32 : isTablet ? 24 : SPACING.lg,
      metricColumns: isTablet ? 4 : 2,
      useTwoColumnCards: isTablet,
      mapCardMaxWidth: isTablet ? 440 : undefined,
      sheetMaxWidth: isTablet ? 420 : undefined,
    };
  }, [width, height]);
}
