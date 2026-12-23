import './styles/tokens.css';
import './styles/components.css';
import { AdminApp } from './admin/AdminApp';
import { PosApp } from './pos/PosApp';

const root = document.getElementById('app');
if (root) {
  const path = window.location.pathname.toLowerCase();
  if (path.startsWith('/admin')) {
    document.title = 'Administración · Punto de Venta';
    new AdminApp(root);
  } else {
    document.title = 'Punto de Venta';
    new PosApp(root);
  }
}
