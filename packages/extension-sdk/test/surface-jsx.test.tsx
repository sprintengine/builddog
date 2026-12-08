/** @jsxImportSource ../src/surfaces */
// JSX is syntax for the same builders: it makes the same components in the
// worker, with no React and no DOM.

import assert from 'node:assert/strict'

import { test } from 'vitest'

import {
  action,
  bind,
  Button,
  compileLayout,
  each,
  Heading,
  List,
  ListItem,
  Stack,
  Text,
} from '../src/surfaces/index.js'

test('JSX makes the components that the builders make', () => {
  const fromJsx = (
    <Stack gap="md">
      <Heading>{bind('/title')}</Heading>
      <>
        <Text muted>Tasks of this project</Text>
      </>
      <List label="Tasks">
        {each(
          '/tasks',
          'id',
          <ListItem title={bind('title')} onPress={action('task.open', { context: { id: bind('id') } })} />,
        )}
      </List>
      <Button id="add" onPress={action('task.add')}>
        Add
      </Button>
    </Stack>
  )
  const fromBuilders = Stack({
    gap: 'md',
    children: [
      Heading({ text: bind('/title') }),
      Text({ muted: true, text: 'Tasks of this project' }),
      List({
        label: 'Tasks',
        children: each(
          '/tasks',
          'id',
          ListItem({ title: bind('title'), onPress: action('task.open', { context: { id: bind('id') } }) }),
        ),
      }),
      Button({ id: 'add', onPress: action('task.add'), text: 'Add' }),
    ],
  })
  assert.deepEqual(compileLayout(fromJsx).components, compileLayout(fromBuilders).components)
})
