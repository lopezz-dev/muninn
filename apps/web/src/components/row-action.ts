/**
 * Acción secundaria de una fila (archivar…): con ratón sale al pasar por encima o al llegar con el teclado, para que
 * la lista no se llene de iconos repetidos; en táctil se ve siempre, porque no hay «pasar por encima».
 * La fila lleva `group`.
 */
export const rowAction =
  'transition-opacity pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 pointer-fine:group-focus-within:opacity-100'
