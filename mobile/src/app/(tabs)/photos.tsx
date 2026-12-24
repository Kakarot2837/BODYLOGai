import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PhotosCheckInView } from '@/components/photos-checkin-view';
import { PhotosCompareView } from '@/components/photos-compare-view';

type PhotosSegment = 'checkin' | 'compare';

export default function PhotosScreen() {
  const [segment, setSegment] = useState<PhotosSegment>('checkin');

  return (
    <SafeAreaView className="flex-1 bg-zinc-950">
      <View className="px-6 pt-6 pb-3 gap-4 border-b border-zinc-900">
        <View className="gap-1">
          <Text className="text-xs font-semibold uppercase tracking-[0.25em] text-zinc-500">
            VISUAL REALITY
          </Text>
          <Text className="text-2xl font-bold tracking-tight text-zinc-50">
            {segment === 'checkin' ? 'Progress Photos' : 'Compare Weeks'}
          </Text>
        </View>

        <View className="flex-row rounded-xl border border-zinc-800 bg-zinc-900 p-1">
          <Pressable
            onPress={() => setSegment('checkin')}
            className={`flex-1 rounded-lg py-2 items-center ${
              segment === 'checkin' ? 'bg-zinc-100' : ''
            }`}>
            <Text
              className={`text-xs font-semibold ${
                segment === 'checkin' ? 'text-zinc-950' : 'text-zinc-400'
              }`}>
              Check-In
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setSegment('compare')}
            className={`flex-1 rounded-lg py-2 items-center ${
              segment === 'compare' ? 'bg-zinc-100' : ''
            }`}>
            <Text
              className={`text-xs font-semibold ${
                segment === 'compare' ? 'text-zinc-950' : 'text-zinc-400'
              }`}>
              Compare
            </Text>
          </Pressable>
        </View>
      </View>

      {segment === 'checkin' ? (
        <PhotosCheckInView />
      ) : (
        <PhotosCompareView onGoToCheckIn={() => setSegment('checkin')} />
      )}
    </SafeAreaView>
  );
}
