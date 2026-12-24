import { Ionicons } from '@expo/vector-icons';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

interface BarcodeScannerModalProps {
  visible: boolean;
  onScanCode: (code: string) => void;
  onClose: () => void;
}

export function BarcodeScannerModal({
  visible,
  onScanCode,
  onClose,
}: BarcodeScannerModalProps) {
  const [permission, requestPermission] = useCameraPermissions();
  const [manualCode, setManualCode] = useState('');
  const scannedRef = useRef(false);

  useEffect(() => {
    if (visible) {
      scannedRef.current = false;
      setManualCode('');
    }
  }, [visible]);

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView className="flex-1 bg-zinc-950">
        <View className="flex-row items-center justify-between px-4 py-3 border-b border-zinc-900">
          <Pressable
            onPress={onClose}
            className="rounded-xl border border-zinc-800 px-3 py-2 active:opacity-70">
            <Text className="text-xs font-semibold text-zinc-300">Cancel</Text>
          </Pressable>
          <Text className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
            Scan Food Barcode
          </Text>
          <View className="w-16" />
        </View>

        {!permission ? (
          <View className="flex-1 items-center justify-center">
            <ActivityIndicator color="#FAFAFA" />
          </View>
        ) : !permission.granted ? (
          <View className="flex-1 items-center justify-center px-6 gap-4">
            <Ionicons name="barcode-outline" size={40} color="#FAFAFA" />
            <Text className="text-lg font-bold text-zinc-50 text-center">
              Camera Permission Required
            </Text>
            <Text className="text-sm text-zinc-400 text-center">
              Allow camera access to scan packaged food barcodes, or type the barcode below.
            </Text>
            <Pressable
              onPress={requestPermission}
              className="rounded-xl bg-zinc-50 px-5 py-3 active:opacity-80">
              <Text className="text-sm font-semibold text-zinc-950">
                Grant Camera Access
              </Text>
            </Pressable>
          </View>
        ) : (
          <View className="flex-1 relative bg-black">
            <CameraView
              style={StyleSheet.absoluteFill}
              facing="back"
              barcodeScannerSettings={{
                barcodeTypes: ['ean13', 'ean8', 'upc_a', 'upc_e', 'code128'],
              }}
              onBarcodeScanned={({ data }) => {
                if (scannedRef.current || !data) return;
                scannedRef.current = true;
                onScanCode(data);
              }}
            />

            <View
              pointerEvents="none"
              className="flex-1 items-center justify-center">
              <View className="w-64 h-36 rounded-2xl border-2 border-zinc-100/80 bg-transparent" />
              <Text className="mt-4 rounded-lg bg-zinc-950/80 px-3 py-1.5 text-xs text-zinc-200">
                Align barcode inside the frame
              </Text>
            </View>
          </View>
        )}

        {/* Manual Barcode Fallback */}
        <View className="px-5 py-4 border-t border-zinc-900 bg-zinc-950 gap-2">
          <Text className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            Or enter barcode manually
          </Text>
          <View className="flex-row gap-2">
            <TextInput
              value={manualCode}
              onChangeText={setManualCode}
              placeholder="e.g. 8901058000290"
              placeholderTextColor="#52525B"
              keyboardType="number-pad"
              className="flex-1 rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 py-2.5 text-sm text-zinc-50"
            />
            <Pressable
              onPress={() => {
                if (manualCode.trim()) onScanCode(manualCode.trim());
              }}
              className="rounded-xl bg-zinc-50 px-4 py-2.5 justify-center active:opacity-80">
              <Text className="text-xs font-semibold text-zinc-950">Lookup</Text>
            </Pressable>
          </View>
        </View>
      </SafeAreaView>
    </Modal>
  );
}
