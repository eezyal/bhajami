import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { getMobileAppVersion } from '../lib/mobile-integrity';
import { recordMobileActivityEvent } from '../lib/mobile-storage';
import { AppFeedbackModal, type AppFeedbackModalTheme } from './AppFeedbackModal';

const FALLBACK_THEME: AppFeedbackModalTheme = {
  surface: '#1a1626',
  surfaceRaised: '#262038',
  text: '#f8f5ef',
  textMuted: '#c4bdd4',
  border: '#3b3352',
  borderStrong: '#524670',
  accent: '#e0a94c',
  accentText: '#1a1208',
  danger: '#f87171',
};

interface MobileErrorBoundaryProps {
  apiBaseUrl: string;
  children: React.ReactNode;
}

interface MobileErrorBoundaryState {
  hasError: boolean;
  errorName: string;
  feedbackOpen: boolean;
}

export class MobileErrorBoundary extends React.Component<
  MobileErrorBoundaryProps,
  MobileErrorBoundaryState
> {
  constructor(props: MobileErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorName: '',
      feedbackOpen: false,
    };
  }

  static getDerivedStateFromError(error: Error): Partial<MobileErrorBoundaryState> {
    return {
      hasError: true,
      errorName: error?.name || 'RenderError',
    };
  }

  componentDidCatch(error: Error): void {
    void recordMobileActivityEvent('crash', {
      errorName: (error?.name || 'Error').slice(0, 60),
      source: 'mobile_error_boundary',
      appVersion: getMobileAppVersion(),
    });
  }

  private handleReset = () => {
    this.setState({ hasError: false, errorName: '', feedbackOpen: false });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <SafeAreaView style={styles.root}>
        <View style={styles.card}>
          <Text style={styles.eyebrow}>SAIRAM</Text>
          <Text style={styles.title}>Something went wrong</Text>
          <Text style={styles.body}>
            bhaJamISai ran into an unexpected error ({this.state.errorName || 'RenderError'}). Your
            saved likes and setlists are safe.
          </Text>
          <View style={styles.actions}>
            <Pressable onPress={this.handleReset} style={styles.primaryBtn}>
              <Text style={styles.primaryBtnText}>Reload App</Text>
            </Pressable>
            <Pressable
              onPress={() => this.setState({ feedbackOpen: true })}
              style={styles.secondaryBtn}
            >
              <Text style={styles.secondaryBtnText}>Report This Crash</Text>
            </Pressable>
          </View>
        </View>

        <AppFeedbackModal
          visible={this.state.feedbackOpen}
          apiBaseUrl={this.props.apiBaseUrl}
          theme={FALLBACK_THEME}
          themeId="evening-sanctuary"
          activeRoute="/crash"
          initialCategory="crash"
          initialMessage={`Unexpected app error (${this.state.errorName || 'RenderError'})`}
          onClose={() => this.setState({ feedbackOpen: false })}
        />
      </SafeAreaView>
    );
  }
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#12101a',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: '#1a1626',
    borderColor: '#3b3352',
    borderWidth: 1,
    borderRadius: 18,
    padding: 22,
  },
  eyebrow: {
    color: '#e0a94c',
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 1.4,
  },
  title: {
    color: '#f8f5ef',
    fontSize: 22,
    fontWeight: '700',
    marginTop: 6,
  },
  body: {
    color: '#c4bdd4',
    fontSize: 14,
    lineHeight: 20,
    marginTop: 8,
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 18,
  },
  primaryBtn: {
    backgroundColor: '#e0a94c',
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 10,
  },
  primaryBtnText: {
    color: '#1a1208',
    fontSize: 13,
    fontWeight: '700',
  },
  secondaryBtn: {
    borderColor: '#524670',
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 10,
  },
  secondaryBtnText: {
    color: '#f8f5ef',
    fontSize: 13,
    fontWeight: '600',
  },
});
