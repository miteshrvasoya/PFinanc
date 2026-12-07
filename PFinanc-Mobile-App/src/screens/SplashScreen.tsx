import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, Animated, Easing, StatusBar, Pressable, useWindowDimensions, AccessibilityInfo, Image,
} from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { LinearGradient } from 'expo-linear-gradient';
import { MaterialIcons } from '@expo/vector-icons';
import * as NativeSplash from 'expo-splash-screen';
import { colors } from '../theme/colors';

interface SplashScreenProps {
  onAnimationFinish: () => void;
}

const MARK = 220;                      // same width the native splash draws the logo at, so the hand-off is seamless
const MINT = colors.primaryFixed;      // #c0ecd6
const GOLD = '#f1d082';
const WORD = ['P', 'F', 'i', 'n', 'a', 'n', 'c'];
const CHIPS: Array<{ icon: React.ComponentProps<typeof MaterialIcons>['name']; label: string }> = [
  { icon: 'lock', label: 'Secure' }, { icon: 'visibility-off', label: 'Private' }, { icon: 'auto-awesome', label: 'AI-powered' },
];
// Sparkles around the coin (offsets in dp from the centre of the logo image).
const SPARKS = [{ x: 56, y: -62, s: 18, d: 700 }, { x: 8, y: -66, s: 12, d: 1050 }, { x: 58, y: -20, s: 11, d: 1350 }];
const STAR = 'M12 0 C12.8 7.2 16.8 11.2 24 12 C16.8 12.8 12.8 16.8 12 24 C11.2 16.8 7.2 12.8 0 12 C7.2 11.2 11.2 7.2 12 0 Z';

const loopValue = (v: Animated.Value, duration: number, delay = 0, easing = Easing.linear) =>
  Animated.loop(Animated.sequence([
    Animated.delay(delay),
    Animated.timing(v, { toValue: 1, duration, easing, useNativeDriver: true }),
    Animated.timing(v, { toValue: 0, duration: 0, useNativeDriver: true }),
  ]));

/**
 * Starts exactly like the native splash (same colour, same logo, same spot) and then comes alive: the logo lifts,
 * ripples and an orbit appear, the coin sparkles, the name types in, and the app's promises pop up while a bar fills.
 * Tap anywhere to skip. Respects the system "reduce motion" setting.
 */
export const SplashScreen: React.FC<SplashScreenProps> = ({ onAnimationFinish }) => {
  const { width, height } = useWindowDimensions();
  const finished = useRef(false);

  // Entrance / one-shot values
  const lift = useRef(new Animated.Value(0)).current;
  const orbitIn = useRef(new Animated.Value(0)).current;
  const letters = useRef(WORD.map(() => new Animated.Value(0))).current;
  const tagline = useRef(new Animated.Value(0)).current;
  const underline = useRef(new Animated.Value(0)).current;
  const chips = useRef(CHIPS.map(() => new Animated.Value(0))).current;
  const footer = useRef(new Animated.Value(0)).current;
  const progress = useRef(new Animated.Value(0)).current;
  const exit = useRef(new Animated.Value(0)).current;

  // Looping values
  const ripple1 = useRef(new Animated.Value(0)).current;
  const ripple2 = useRef(new Animated.Value(0)).current;
  const orbit = useRef(new Animated.Value(0)).current;
  const breathe = useRef(new Animated.Value(0)).current;
  const sparks = useRef(SPARKS.map(() => new Animated.Value(0))).current;
  const orbA = useRef(new Animated.Value(0)).current;
  const orbB = useRef(new Animated.Value(0)).current;

  const particles = useMemo(() => Array.from({ length: 14 }, (_, i) => ({
    left: ((i * 73 + 19) % 100) / 100, size: 2 + ((i * 5) % 4), dur: 5200 + ((i * 611) % 4200), delay: (i * 370) % 3000, drift: 0.25 + ((i * 13) % 20) / 100,
    v: new Animated.Value(0),
  })), []);

  const [reduceMotion, setReduceMotion] = useState<boolean | null>(null);
  useEffect(() => { AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion).catch(() => setReduceMotion(false)); }, []);

  const finish = () => {
    if (finished.current) return;
    finished.current = true;
    Animated.timing(exit, { toValue: 1, duration: 380, easing: Easing.in(Easing.cubic), useNativeDriver: true }).start(() => onAnimationFinish());
  };

  useEffect(() => {
    if (reduceMotion === null) return;
    if (reduceMotion) {
      // Calm version: everything visible straight away, then a short fade.
      [lift, orbitIn, tagline, underline, footer, progress, ...letters, ...chips].forEach((v) => v.setValue(1));
      const t = setTimeout(finish, 900);
      return () => clearTimeout(t);
    }

    const out = Easing.out(Easing.cubic);
    const running: Animated.CompositeAnimation[] = [];
    const run = (a: Animated.CompositeAnimation) => { running.push(a); a.start(); };

    // Ambient loops
    run(loopValue(ripple1, 2600, 150, Easing.out(Easing.quad)));
    run(loopValue(ripple2, 2600, 1450, Easing.out(Easing.quad)));
    run(loopValue(orbit, 9000));
    run(Animated.loop(Animated.sequence([
      Animated.timing(breathe, { toValue: 1, duration: 1600, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      Animated.timing(breathe, { toValue: 0, duration: 1600, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
    ])));
    sparks.forEach((v, i) => run(loopValue(v, 1500, SPARKS[i].d, Easing.out(Easing.quad))));
    run(Animated.loop(Animated.sequence([
      Animated.timing(orbA, { toValue: 1, duration: 5200, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      Animated.timing(orbA, { toValue: 0, duration: 5200, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
    ])));
    run(Animated.loop(Animated.sequence([
      Animated.timing(orbB, { toValue: 1, duration: 6400, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      Animated.timing(orbB, { toValue: 0, duration: 6400, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
    ])));
    particles.forEach((p) => run(loopValue(p.v, p.dur, p.delay)));

    // Timeline
    run(Animated.timing(lift, { toValue: 1, duration: 800, delay: 250, easing: Easing.out(Easing.back(1.1)), useNativeDriver: true }));
    run(Animated.timing(orbitIn, { toValue: 1, duration: 700, delay: 600, useNativeDriver: true }));
    letters.forEach((v, i) => run(Animated.timing(v, { toValue: 1, duration: 520, delay: 650 + i * 70, easing: Easing.out(Easing.back(1.4)), useNativeDriver: true })));
    run(Animated.timing(tagline, { toValue: 1, duration: 500, delay: 1250, easing: out, useNativeDriver: true }));
    run(Animated.timing(underline, { toValue: 1, duration: 700, delay: 1150, easing: out, useNativeDriver: true }));
    chips.forEach((v, i) => run(Animated.spring(v, { toValue: 1, delay: 1550 + i * 140, tension: 70, friction: 7, useNativeDriver: true })));
    run(Animated.timing(footer, { toValue: 1, duration: 400, delay: 700, useNativeDriver: true }));
    run(Animated.timing(progress, { toValue: 1, duration: 2300, delay: 600, easing: Easing.inOut(Easing.quad), useNativeDriver: false }));

    const t = setTimeout(finish, 3200);
    return () => { clearTimeout(t); running.forEach((a) => a.stop()); };
  }, [reduceMotion]);

  const cx = width / 2;
  const cy = height / 2;
  const liftY = lift.interpolate({ inputRange: [0, 1], outputRange: [0, -78] });
  const liftScale = lift.interpolate({ inputRange: [0, 1], outputRange: [1, 0.86] });
  const breatheScale = breathe.interpolate({ inputRange: [0, 1], outputRange: [1, 1.035] });
  const ring = (v: Animated.Value) => ({
    opacity: v.interpolate({ inputRange: [0, 0.15, 1], outputRange: [0, 0.45, 0] }),
    transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.5, 2.0] }) }],
  });
  const spin = orbit.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  const barWidth = progress.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] });
  const exitScale = exit.interpolate({ inputRange: [0, 1], outputRange: [1, 1.08] });
  const exitOpacity = exit.interpolate({ inputRange: [0, 1], outputRange: [1, 0] });

  return (
    <Pressable style={styles.root} onPress={finish} accessibilityRole="button" accessibilityLabel="PFinanc is loading. Tap to continue.">
      <Animated.View
        style={[StyleSheet.absoluteFill, { opacity: exitOpacity, transform: [{ scale: exitScale }] }]}
        onLayout={() => { NativeSplash.hideAsync().catch(() => undefined); }}
      >
        <StatusBar barStyle="light-content" />
        <LinearGradient colors={[colors.primaryContainer, '#0a2e21', '#00130d']} start={{ x: 0.1, y: 0 }} end={{ x: 0.9, y: 1 }} style={StyleSheet.absoluteFill} />

        {/* Drifting light */}
        <Animated.View style={[styles.orbTop, { transform: [{ translateX: orbA.interpolate({ inputRange: [0, 1], outputRange: [0, -40] }) }, { translateY: orbA.interpolate({ inputRange: [0, 1], outputRange: [0, 50] }) }] }]} />
        <Animated.View style={[styles.orbBottom, { transform: [{ translateX: orbB.interpolate({ inputRange: [0, 1], outputRange: [0, 50] }) }, { translateY: orbB.interpolate({ inputRange: [0, 1], outputRange: [0, -40] }) }] }]} />

        {/* Rising particles */}
        {particles.map((p, i) => (
          <Animated.View
            key={i}
            pointerEvents="none"
            style={{
              position: 'absolute', left: p.left * width, bottom: height * 0.08, width: p.size, height: p.size, borderRadius: p.size, backgroundColor: i % 3 === 0 ? GOLD : MINT,
              opacity: p.v.interpolate({ inputRange: [0, 0.2, 0.8, 1], outputRange: [0, 0.55, 0.4, 0] }),
              transform: [{ translateY: p.v.interpolate({ inputRange: [0, 1], outputRange: [0, -height * p.drift * 2.2] }) }],
            }}
          />
        ))}

        {/* Logo block: starts where the native splash leaves off, then lifts */}
        <Animated.View style={[styles.markWrap, { left: cx - MARK / 2, top: cy - MARK / 2, transform: [{ translateY: liftY }, { scale: liftScale }] }]}>
          <Animated.View style={[styles.ripple, ring(ripple1)]} />
          <Animated.View style={[styles.ripple, ring(ripple2)]} />

          <Animated.View style={[styles.orbitBox, { opacity: orbitIn, transform: [{ rotate: spin }] }]}>
            <Svg width={MARK + 60} height={MARK + 60} viewBox="0 0 280 280">
              <Circle cx="140" cy="140" r="132" stroke={MINT} strokeOpacity={0.22} strokeWidth="1.5" strokeDasharray="2 9" fill="none" strokeLinecap="round" />
            </Svg>
            <View style={[styles.orbitDot, { top: 2, left: 140 - 4, backgroundColor: GOLD }]} />
            <View style={[styles.orbitDot, { bottom: 2, left: 140 - 3, width: 6, height: 6, backgroundColor: MINT }]} />
          </Animated.View>

          <Animated.View style={{ transform: [{ scale: breatheScale }] }}>
            <Image source={require('../../assets/splash-icon.png')} style={{ width: MARK, height: MARK }} resizeMode="contain" />
          </Animated.View>

          {/* Coin sparkles */}
          {SPARKS.map((sp, i) => (
            <Animated.View
              key={i}
              pointerEvents="none"
              style={{
                position: 'absolute', left: MARK / 2 + sp.x - sp.s / 2, top: MARK / 2 + sp.y - sp.s / 2, width: sp.s, height: sp.s,
                opacity: sparks[i].interpolate({ inputRange: [0, 0.15, 0.6, 1], outputRange: [0, 1, 0.6, 0] }),
                transform: [{ scale: sparks[i].interpolate({ inputRange: [0, 0.45, 1], outputRange: [0.2, 1.1, 0.3] }) }, { rotate: sparks[i].interpolate({ inputRange: [0, 1], outputRange: ['0deg', '120deg'] }) }],
              }}
            >
              <Svg width={sp.s} height={sp.s} viewBox="0 0 24 24"><Path d={STAR} fill="#fff4cf" /></Svg>
            </Animated.View>
          ))}
        </Animated.View>

        {/* Name, tagline, promises */}
        <View style={[styles.textBlock, { top: cy - 6 }]} pointerEvents="none">
          <View style={styles.wordRow}>
            {WORD.map((ch, i) => (
              <Animated.Text
                key={i}
                style={[styles.word, { color: i === 0 ? MINT : colors.onPrimary, opacity: letters[i], transform: [{ translateY: letters[i].interpolate({ inputRange: [0, 1], outputRange: [26, 0] }) }, { scale: letters[i].interpolate({ inputRange: [0, 1], outputRange: [0.7, 1] }) }] }]}
              >
                {ch}
              </Animated.Text>
            ))}
          </View>
          <Animated.View style={[styles.underline, { transform: [{ scaleX: underline }], opacity: underline }]} />
          <Animated.Text style={[styles.tagline, { opacity: tagline, transform: [{ translateY: tagline.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }] }]}>
            Your family's wealth, in one place
          </Animated.Text>
          <View style={styles.chipRow}>
            {CHIPS.map((c, i) => (
              <Animated.View
                key={c.label}
                style={[styles.chip, { opacity: chips[i], transform: [{ translateY: chips[i].interpolate({ inputRange: [0, 1], outputRange: [18, 0] }) }, { scale: chips[i].interpolate({ inputRange: [0, 1], outputRange: [0.8, 1] }) }] }]}
              >
                <MaterialIcons name={c.icon} size={13} color={MINT} />
                <Text style={styles.chipText}>{c.label}</Text>
              </Animated.View>
            ))}
          </View>
        </View>

        {/* Progress */}
        <Animated.View style={[styles.footer, { opacity: footer }]} pointerEvents="none">
          <View style={styles.track}>
            <Animated.View style={[styles.bar, { width: barWidth }]}>
              <LinearGradient colors={[MINT, GOLD]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} />
            </Animated.View>
          </View>
          <Text style={styles.footerText}>Tap to skip</Text>
        </Animated.View>
      </Animated.View>
    </Pressable>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.primaryContainer },
  orbTop: { position: 'absolute', top: -110, right: -100, width: 320, height: 320, borderRadius: 160, backgroundColor: 'rgba(192, 236, 214, 0.08)' },
  orbBottom: { position: 'absolute', bottom: -140, left: -110, width: 360, height: 360, borderRadius: 180, backgroundColor: 'rgba(241, 208, 130, 0.05)' },
  markWrap: { position: 'absolute', width: MARK, height: MARK, alignItems: 'center', justifyContent: 'center' },
  ripple: { position: 'absolute', width: 150, height: 150, borderRadius: 75, borderWidth: 1.5, borderColor: MINT, top: MARK / 2 - 75 + 12, left: MARK / 2 - 75 },
  orbitBox: { position: 'absolute', width: MARK + 60, height: MARK + 60, left: -30, top: -30 },
  orbitDot: { position: 'absolute', width: 8, height: 8, borderRadius: 4 },
  textBlock: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  wordRow: { flexDirection: 'row', alignItems: 'flex-end', height: 52 },
  word: { fontFamily: 'PlusJakartaSans_800ExtraBold', fontSize: 42, letterSpacing: -1 },
  underline: { width: 64, height: 3, borderRadius: 2, backgroundColor: GOLD, marginTop: 6, marginBottom: 12 },
  tagline: { fontFamily: 'Inter_500Medium', fontSize: 14, color: colors.onPrimaryContainer },
  chipRow: { flexDirection: 'row', gap: 8, marginTop: 22 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 11, paddingVertical: 6, borderRadius: 999, backgroundColor: 'rgba(192,236,214,0.10)', borderWidth: 1, borderColor: 'rgba(192,236,214,0.22)' },
  chipText: { fontFamily: 'Inter_600SemiBold', fontSize: 11.5, color: MINT },
  footer: { position: 'absolute', left: 0, right: 0, bottom: 44, alignItems: 'center', gap: 12 },
  track: { width: 140, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.12)', overflow: 'hidden' },
  bar: { height: 4, borderRadius: 2, overflow: 'hidden' },
  footerText: { fontFamily: 'Inter_500Medium', fontSize: 11, color: 'rgba(255,255,255,0.4)' },
});
