import { Pressable, Text, View } from 'react-native';

import type { SelectOption } from '@/constants/options';

interface OptionGroupProps<T extends string> {
  label: string;
  options: SelectOption<T>[];
  value: T;
  onChange: (value: T) => void;
  vertical?: boolean;
}

export function OptionGroup<T extends string>({
  label,
  options,
  value,
  onChange,
  vertical = false,
}: OptionGroupProps<T>) {
  return (
    <View className="gap-2.5">
      <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
        {label}
      </Text>
      <View className={vertical ? 'gap-2' : 'flex-row flex-wrap gap-2'}>
        {options.map((option) => {
          const selected = option.value === value;
          return (
            <Pressable
              key={option.value}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => onChange(option.value)}
              className={`rounded-xl border px-3.5 py-3 ${
                vertical ? 'w-full' : 'flex-1 min-w-[100px]'
              } ${
                selected
                  ? 'border-zinc-100 bg-zinc-100'
                  : 'border-zinc-800 bg-zinc-900'
              }`}>
              <Text
                className={`text-sm font-semibold ${
                  vertical ? 'text-left' : 'text-center'
                } ${selected ? 'text-zinc-950' : 'text-zinc-200'}`}>
                {option.label}
              </Text>
              {option.description ? (
                <Text
                  className={`mt-0.5 text-xs ${
                    selected ? 'text-zinc-700' : 'text-zinc-400'
                  }`}>
                  {option.description}
                </Text>
              ) : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
