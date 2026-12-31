import { expect, type Page } from '@playwright/test';

export async function checkGnm(page: Page, open: () => Promise<void>, studio: boolean) {
  const requests: string[] = [];
  page.context().on('request', request => {
    if (new URL(request.url()).pathname.includes('/gnm/')) requests.push(request.url());
  });
  let fail = false;
  await page.context().route('**/gnm/gnm-worker.js', route => route.fulfill({ contentType: 'text/javascript', body: `
    self.onmessage = ({data}) => {
      if (data.type === 'init') self.postMessage(${fail ? "{type:'error',reason:'accuracy'}" : "{type:'ready',delegate:'GPU'}"});
      if (data.type === 'frame') {
        data.frame.close();
        self.postMessage({type:'result',elapsed:12,result:{
          faceLandmarks:[[]],faceBlendshapes:[],signedShapes:true,
          facialTransformationMatrixes:[{data:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]}]
        }});
        self.postMessage({type:'consumed'});
      }
    };` }));
  await open();
  const select = page.getByTestId('face-engine'), status = page.getByTestId('tracking-status');
  await expect(select).toHaveValue('mediapipe');
  await page.getByRole('button', { name: 'Start camera' }).click();
  await expect(status).toHaveAttribute('data-state', 'tracking');
  expect(requests).toEqual([]);
  await page.getByRole('button', { name: 'Calibrate' }).click();
  await expect(page.getByText('Neutral pose saved')).toBeVisible();
  await select.selectOption('gnm');
  await expect(page.getByText('Neutral pose saved')).toHaveCount(0);
  if (studio) await expect(page.getByTestId('body-tracking-toggle')).toBeDisabled();
  await expect(page.getByText(/Average per frame: 12.0 ms/)).toBeVisible();
  await expect(status).toHaveAttribute('data-state', 'tracking');
  await select.selectOption('mediapipe');
  await expect(status).toHaveAttribute('data-state', 'tracking');
  fail = true;
  await select.selectOption('gnm');
  await expect(page.getByTestId('face-engine-notice')).toContainText('accuracy');
  await expect(select).toHaveValue('mediapipe');
  await expect(status).toHaveAttribute('data-state', 'tracking');
  if (studio) await expect(page.getByTestId('body-tracking-toggle')).toBeEnabled();
  await page.getByRole('button', { name: 'Stop camera' }).click();
}
