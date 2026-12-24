import { Ionicons } from '@expo/vector-icons';
import { useMemo, useRef, useState } from 'react';
import { Image, PanResponder, Text, View } from 'react-native';

interface BeforeAfterSliderProps {
  beforeUri: string;
  afterUri: string;
  beforeLabel: string;
  afterLabel: string;
}

export function BeforeAfterSlider({
  beforeUri,
  afterUri,
  beforeLabel,
  afterLabel,
}: BeforeAfterSliderProps) {
  const [containerWidth, setContainerWidth] = useState(0);
  const [ratio, setRatio] = useState(0.5);
  const startRatioRef = useRef(0.5);
  const widthRef = useRef(0);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (evt) => {
          const w = widthRef.current;
          if (w <= 0) return;
          const nextRatio = Math.max(0, Math.min(1, evt.nativeEvent.locationX / w));
          startRatioRef.current = nextRatio;
          setRatio(nextRatio);
        },
        onPanResponderMove: (_evt, gestureState) => {
          const w = widthRef.current;
          if (w <= 0) return;
          const nextRatio = Math.max(
            0,
            Math.min(1, startRatioRef.current + gestureState.dx / w)
          );
          setRatio(nextRatio);
        },
      }),
    []
  );

  const containerHeight = containerWidth > 0 ? Math.round(containerWidth * (4 / 3)) : 360;
  const dividerX = containerWidth * ratio;

  return (
    <View
      onLayout={(e) => {
        const w = e.nativeEvent.layout.width;
        widthRef.current = w;
        setContainerWidth(w);
      }}
      {...panResponder.panHandlers}
      className="w-full overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900 relative"
      style={{ height: containerHeight }}>
      {/* Base Layer: After Photo */}
      <Image
        source={{ uri: afterUri }}
        resizeMode="cover"
        style={{ width: '100%', height: containerHeight }}
      />

      {/* Clipped Top Layer: Before Photo */}
      {containerWidth > 0 ? (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            bottom: 0,
            width: dividerX,
            overflow: 'hidden',
          }}>
          <Image
            source={{ uri: beforeUri }}
            resizeMode="cover"
            style={{ width: containerWidth, height: containerHeight }}
          />
        </View>
      ) : null}

      {/* Labels */}
      <View
        pointerEvents="none"
        className="absolute top-3 left-3 rounded-lg bg-zinc-950/80 px-2.5 py-1 border border-zinc-800">
        <Text className="text-[11px] font-semibold text-zinc-100">{beforeLabel}</Text>
      </View>
      <View
        pointerEvents="none"
        className="absolute top-3 right-3 rounded-lg bg-zinc-950/80 px-2.5 py-1 border border-zinc-800">
        <Text className="text-[11px] font-semibold text-zinc-100">{afterLabel}</Text>
      </View>

      {/* Draggable Vertical Divider */}
      {containerWidth > 0 ? (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            left: dividerX - 1,
            width: 2,
            backgroundColor: '#FAFAFA',
          }}>
          <View
            className="items-center justify-center rounded-full bg-zinc-50 border border-zinc-900"
            style={{
              position: 'absolute',
              top: containerHeight / 2 - 18,
              left: -17,
              width: 36,
              height: 36,
            }}>
            <Ionicons name="swap-horizontal" size={16} color="#09090B" />
          </View>
        </View>
      ) : null}
    </View>
  );
}
