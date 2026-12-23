import { createRouter, createWebHistory } from 'vue-router';
import HomeView from './views/HomeView.vue';
import CreateView from './views/CreateView.vue';
import CardView from './views/CardView.vue';
import PrintView from './views/PrintView.vue';
import NotFoundView from './views/NotFoundView.vue';

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'home', component: HomeView, meta: { title: 'Draw to Life — AR Card Game' } },
    { path: '/create', name: 'create', component: CreateView, meta: { title: 'สร้างการ์ด — Draw to Life' } },
    { path: '/cards/:id', name: 'card', component: CardView, meta: { title: 'การ์ด — Draw to Life' } },
    { path: '/cards/:id/print', name: 'print', component: PrintView, meta: { title: 'พิมพ์การ์ด — Draw to Life' } },
    {
      path: '/scan',
      name: 'scan',
      component: () => import('./views/ScanView.vue'),
      meta: { title: 'สแกนต่อสู้ — Draw to Life', immersive: true },
    },
    { path: '/:pathMatch(.*)*', name: 'not-found', component: NotFoundView, meta: { title: 'ไม่พบหน้า — Draw to Life' } },
  ],
  scrollBehavior(to, from, savedPosition) {
    if (savedPosition) return savedPosition;
    return { top: 0 };
  },
});

router.afterEach((to) => {
  if (to.meta?.title) document.title = to.meta.title;
});

export default router;
