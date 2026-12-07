import React from 'react';
import { Pressable, StyleProp, ViewStyle } from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { usePrivacy } from '../context/PrivacyContext';
import { colors } from '../theme/colors';

/** The eye in screen headers: scan to show balances, tap again to hide them, or switch hiding on. */
export const PrivacyEye: React.FC<{ color?: string; size?: number; style?: StyleProp<ViewStyle> }> = ({ color = colors.primary, size = 22, style }) => {
  const { eye, pressEye } = usePrivacy();
  const label = eye === 'reveal' ? 'Show balances with fingerprint' : eye === 'rehide' ? 'Hide balances' : 'Turn on balance hiding';
  return (
    <Pressable onPress={() => { pressEye(); }} style={style} hitSlop={8} accessibilityRole="button" accessibilityLabel={label}>
      <MaterialIcons name={eye === 'reveal' ? 'visibility-off' : 'visibility'} size={size} color={color} />
    </Pressable>
  );
};
