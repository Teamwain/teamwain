// Entry point of the app: Expo calls this file (package.json "main"). Everything else lives in src/.
import { createElement } from 'react';
import { registerRootComponent } from 'expo';
import App from './src/ui/App';
import { ErrorGate } from './src/ui/ErrorGate';

// ErrorGate shows a message with a "Report the error" button when something unexpected goes wrong.
registerRootComponent(() => createElement(ErrorGate, null, createElement(App)));
