import { AvenxApp } from 'avenx-core/runtime';
import Card from './components/card.component.js';
import AuthGuard from './guards/auth.guard.js';

const app = new AvenxApp({ target: '#app' });

app.register('Card', Card);

export { AuthGuard };
