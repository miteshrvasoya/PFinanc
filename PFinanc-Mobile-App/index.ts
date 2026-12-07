import { registerRootComponent } from 'expo';

// Defines the background SMS-scan task. It must run when the bundle loads, before any screen, so Android can start it with the app closed.
import './src/background/smsTask';

import App from './App';

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(App);
