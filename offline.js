document.addEventListener('DOMContentLoaded', () => {
  const downloadButton = document.getElementById('offline-download-btn');
  const status = document.getElementById('offline-status');
  if (!downloadButton || !status) return;

  let downloading = false;
  let offlineInstalled = false;

  const showStatus = (message) => {
    status.textContent = message;
    status.style.display = 'block';
  };

  const setOfflineButtonState = (installed) => {
    offlineInstalled = installed;
    downloadButton.textContent = installed ? '🗑' : '⬇';
    downloadButton.setAttribute(
      'aria-label',
      installed
        ? 'Supprimer le site et ses fichiers hors ligne'
        : 'Télécharger le site pour une consultation hors ligne',
    );
    downloadButton.title = installed
      ? 'Supprimer le hors ligne'
      : 'Télécharger le site pour le consulter hors ligne';
  };

  const isOfflineInstalled = async () => {
    if (!('caches' in window)) return false;

    for (const cacheName of await caches.keys()) {
      if (!cacheName.startsWith('aurnelcy-')) continue;

      const cache = await caches.open(cacheName);
      if (
        await cache.match('./__aurnelcy_offline_ready')
        || await cache.match('./feature/40mP feat. 初音ミク - トリノコシティ song.mp3')
      ) {
        return true;
      }
    }

    return false;
  };

  isOfflineInstalled().then(setOfflineButtonState).catch(() => setOfflineButtonState(false));

  navigator.serviceWorker.register('./service-worker.js').then(async (registration) => {
    await registration.update();

    registration.addEventListener('updatefound', () => {
      const worker = registration.installing;
      if (!worker) return;

      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) {
          sessionStorage.setItem('aurnelcy-update-reload', '1');
          showStatus('Une mise à jour du site hors ligne est disponible. Installation en cours…');
        }
      });
    });

    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return;

      const shouldReload = sessionStorage.getItem('aurnelcy-update-reload') === '1';
      if (!shouldReload) return;

      refreshing = true;
      sessionStorage.removeItem('aurnelcy-update-reload');
      window.location.reload();
    });

    const checkForUpdates = () => {
      if (navigator.onLine) {
        registration.update().catch(() => {});
      }
    };

    window.addEventListener('focus', checkForUpdates);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) checkForUpdates();
    });
    window.setInterval(checkForUpdates, 60 * 60 * 1000);
  }).catch((error) => {
    console.error('Impossible d’enregistrer le service worker.', error);
  });

  downloadButton.addEventListener('click', async () => {
    if (downloading) return;

    if (offlineInstalled) {
      downloading = true;
      downloadButton.disabled = true;
      showStatus('Suppression des fichiers hors ligne…');

      try {
        if ('caches' in window) {
          for (const cacheName of await caches.keys()) {
            if (cacheName.startsWith('aurnelcy-')) {
              await caches.delete(cacheName);
            }
          }
        }

        if ('serviceWorker' in navigator) {
          const registrations = await navigator.serviceWorker.getRegistrations();
          await Promise.all(
            registrations
              .filter((registration) =>
                registration.active?.scriptURL.endsWith('/service-worker.js')
                || registration.waiting?.scriptURL.endsWith('/service-worker.js')
                || registration.installing?.scriptURL.endsWith('/service-worker.js'),
              )
              .map((registration) => registration.unregister()),
          );
        }

        setOfflineButtonState(false);
        showStatus('Les fichiers hors ligne ont été supprimés.');
      } catch (error) {
        console.error('Impossible de supprimer le mode hors ligne.', error);
        showStatus('Impossible de supprimer tous les fichiers hors ligne.');
      } finally {
        downloading = false;
        downloadButton.disabled = false;
      }
      return;
    }

    if (!('serviceWorker' in navigator) || !window.isSecureContext) {
      showStatus('Le téléchargement hors ligne nécessite une connexion HTTPS.');
      return;
    }

    downloading = true;
    downloadButton.disabled = true;
    showStatus('Téléchargement du site et de sa musique… Garde cette page ouverte jusqu’à la fin.');

    try {
      const registration = await navigator.serviceWorker.register('./service-worker.js');
      const pendingWorker = registration.installing || registration.waiting;
      if (pendingWorker) {
        await new Promise((resolve, reject) => {
          const onStateChange = () => {
            if (pendingWorker.state === 'activated') {
              pendingWorker.removeEventListener('statechange', onStateChange);
              resolve();
            } else if (pendingWorker.state === 'redundant') {
              pendingWorker.removeEventListener('statechange', onStateChange);
              reject(new Error('Le service worker n’a pas pu être activé.'));
            }
          };

          pendingWorker.addEventListener('statechange', onStateChange);
          onStateChange();
        });
      }
      await navigator.serviceWorker.ready;

      const worker = registration.active || navigator.serviceWorker.controller;
      if (!worker) throw new Error('Aucun service worker actif.');

      const channel = new MessageChannel();
      channel.port1.onmessage = ({ data }) => {
        if (data.type === 'CACHE_PROGRESS') {
          showStatus(`Enregistrement hors ligne : ${data.completed}/${data.total}`);
          return;
        }

        if (data.type === 'CACHE_COMPLETE') {
          if (data.failed.length > 0) {
            showStatus(
              `${data.failed.length} fichier(s) n’ont pas pu être enregistrés. Vérifie ta connexion et réessaie.`,
            );
          } else {
            setOfflineButtonState(true);
            showStatus(
              'Le site est prêt hors ligne (environ 35 Mo, musique comprise). Sur iPhone, ajoute-le aussi à l’écran d’accueil via Partager.',
            );
          }

          downloading = false;
          downloadButton.disabled = false;
          channel.port1.close();
          return;
        }

        if (data.type === 'CACHE_ERROR') {
          showStatus(data.message);
          downloading = false;
          downloadButton.disabled = false;
          channel.port1.close();
        }
      };

      worker.postMessage({ type: 'CACHE_OFFLINE_ASSETS' }, [channel.port2]);
    } catch (error) {
      console.error('Impossible de démarrer le téléchargement hors ligne.', error);
      showStatus('Impossible de préparer le mode hors ligne. Vérifie ta connexion et réessaie.');
      downloading = false;
      downloadButton.disabled = false;
    }
  });
});
