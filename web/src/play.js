// The AR player (camera access, marker detection, pose tracking) is implemented
// in Phase 3–5; the button stays disabled until the detection pipeline lands.
const startButton = document.querySelector('#start-camera');

if (startButton) {
  startButton.title = 'ฟีเจอร์กล้องจะเปิดใน Phase 3–5';
}
