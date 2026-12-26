// Images of styles and operations (Ken, 2026-12-26): optional, only in the
// portal added and removed.
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { App } from '../App.jsx';
import { createSupabaseRepository } from '../lib/repository.js';
import { NOW, called, createFakeRepo } from './fakeRepo.js';

const small = new Blob(['small'], { type: 'image/jpeg' });
vi.mock('../lib/image.js', () => ({
  shrinkImage: vi.fn(async (file) => {
    if (file.name === 'broken.jpg') throw new Error('unreadable');
    return small;
  }),
}));
beforeAll(() => {
  URL.createObjectURL = vi.fn(() => 'blob:preview');
  URL.revokeObjectURL = vi.fn();
});

async function openCatalog(prepare) {
  const repo = createFakeRepo({ session: true });
  prepare?.(repo);
  const user = userEvent.setup({ applyAccept: false });
  render(<App repo={repo} clock={() => NOW} startupLink={{ isPasswordReset: false, linkFailed: false }} />);
  await screen.findByText('Good day, Ken');
  await user.click(screen.getAllByRole('button', { name: /Catalog/ })[0]);
  await screen.findByRole('table');
  return { repo, user };
}
const table = () => within(document.querySelector('table.list-table'));
const photo = (name = 'photo.png') => new File(['x'], name, { type: 'image/png' });

test('An existing style gets an image: preview, save, change and remove', async () => {
  const { repo, user } = await openCatalog();
  await user.click(table().getByRole('button', { name: 'Add image: Polo Straight' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Image of Polo Straight' }));
  expect(dialog.getByText('No image yet')).toBeInTheDocument();
  expect(dialog.queryByRole('button', { name: 'Remove image' })).toBeNull();
  await user.upload(dialog.getByLabelText('Choose an image'), photo());
  expect(await dialog.findByRole('img', { name: 'Image of Polo Straight' })).toHaveAttribute('src', 'blob:preview');
  expect(called(repo, 'setImage')).toHaveLength(0); // only a preview
  await user.click(dialog.getByRole('button', { name: 'Save image' }));
  expect(await screen.findByText('Image saved.')).toBeInTheDocument();
  expect(called(repo, 'setImage')).toEqual([['setImage', 'style', 's1', small]]);

  await user.click(await table().findByRole('button', { name: 'View image of Polo Straight' }));
  const again = within(screen.getByRole('dialog', { name: 'Image of Polo Straight' }));
  expect(await again.findByRole('img')).toBeInTheDocument();
  expect(again.getByRole('button', { name: 'Change image' })).toBeInTheDocument();
  await user.click(again.getByRole('button', { name: 'Remove image' }));
  const ask = within(await screen.findByRole('dialog', { name: 'Remove this image?' }));
  await user.click(ask.getByRole('button', { name: 'Remove image' }));
  expect(await screen.findByText('Image removed.')).toBeInTheDocument();
  expect(called(repo, 'setImage')[1]).toEqual(['setImage', 'style', 's1', null]);
  expect(await table().findByRole('button', { name: 'Add image: Polo Straight' })).toBeInTheDocument();
});

test('An existing operation too; Cancel drops the preview; an unreadable file says so', async () => {
  const { repo, user } = await openCatalog();
  await user.click(table().getByRole('button', { name: 'Open: Polo Straight' }));
  await user.click(table().getByRole('button', { name: 'Add image: Pocket' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Image of Pocket' }));
  await user.upload(dialog.getByLabelText('Choose an image'), photo('broken.jpg'));
  expect(await dialog.findByText(/can't be used as an image/)).toBeInTheDocument();
  await user.upload(dialog.getByLabelText('Choose an image'), photo());
  await user.click(await dialog.findByRole('button', { name: 'Cancel' }));
  expect(await dialog.findByText('No image yet')).toBeInTheDocument();
  await user.upload(dialog.getByLabelText('Choose an image'), photo());
  await user.click(await dialog.findByRole('button', { name: 'Save image' }));
  await waitFor(() => expect(called(repo, 'setImage')).toEqual([['setImage', 'operation', 'o2', small]]));
});

test('An image that cannot be loaded: a message and Try again', async () => {
  const { repo, user } = await openCatalog((r) => (r.styles[0].image = 's1/9.jpg'));
  await user.click(table().getByRole('button', { name: 'View image of Polo Straight' }));
  expect(await screen.findByText('The image could not be loaded.')).toBeInTheDocument();
  repo.files['s1/9.jpg'] = small;
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByRole('img', { name: 'Image of Polo Straight' })).toBeInTheDocument();
});

test('Deleting a style deletes its images, also of its operations', async () => {
  const { repo, user } = await openCatalog((r) => {
    r.styles[2].image = 's3/1.jpg';
    r.styles[2].operations = [
      { id: 'o9', name: 'Seam', sequence: 1, active: true, jobRoleIds: [], lines: 0, rates: [], image: 'o9/2.jpg' },
    ];
  });
  await user.click(table().getByRole('button', { name: 'Delete: Old Blouse' }));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
  await waitFor(() => expect(called(repo, 'removeImages')).toEqual([['removeImages', ['s3/1.jpg', 'o9/2.jpg']]]));
});

test('The files: the old one goes after saving; a refused change leaves no file', async () => {
  const log = [];
  let refuse = false;
  const db = {
    storage: {
      from: (bucket) => ({
        upload: async (path) => (log.push(['upload', bucket, path]), { data: {}, error: null }),
        remove: async (paths) => (log.push(['remove', ...paths]), { data: [], error: null }),
      }),
    },
    rpc: async (name, p) => {
      log.push([name, p.p_path]);
      return refuse ? { data: null, error: { message: 'NOT_FOUND' } } : { data: 'id1/old.jpg', error: null };
    },
  };
  const repo = createSupabaseRepository(db);
  await repo.setImage('style', 'id1', small);
  const path = log[0][2];
  expect(path).toMatch(/^id1\/[0-9a-f-]{36}\.jpg$/);
  expect(log).toEqual([['upload', 'catalog-images', path], ['sa_set_image', path], ['remove', 'id1/old.jpg']]);
  log.length = 0;
  refuse = true;
  await expect(repo.setImage('style', 'id1', small)).rejects.toThrow();
  expect(log.at(-1)).toEqual(['remove', log[0][2]]);
});
