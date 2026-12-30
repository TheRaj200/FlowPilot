export function Woodcut({ scene }: { scene: 'sail' | 'bridge' | 'cranes' }) {
  return <div aria-hidden="true" className={'woodcut ' + scene} />
}
