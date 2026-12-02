# Asciidoctor extension for the preview scroll sync.
#
# Adds the role `srcline-<n>` to every block of the main document, where <n>
# is the 1-based source line the block starts on. The preview page uses it to
# scroll to the rendered position of a source line and to highlight it.
#
# Table rows and the terms of a description list are not rendered with their
# role. The table gets the additional role `srcrows-<n>_<n>...` (rows in the
# output order: head, foot, body) and the description list `srcitems-<n>_<n>...`
# (the first term of each item) instead. The line of a row is the line of its
# first cell.
require 'asciidoctor/extensions'

Asciidoctor::Extensions.register do
  preprocessor do
    process do |document, reader|
      document.sourcemap = true
      reader
    end
  end

  tree_processor do
    process do |document|
      docfile = document.attr('docfile')
      # content from included files is skipped, their lines are not in the buffer
      in_buffer = lambda do |loc|
        loc && !(loc.file && docfile && File.expand_path(loc.file, document.base_dir) != docfile)
      end
      lines_of = lambda do |nodes|
        locs = nodes.map { |n| n && n.source_location }
        locs.all? { |loc| in_buffer.call(loc) } ? locs.map(&:lineno) : nil
      end
      document.find_by { |node| node.source_location }.each do |node|
        loc = node.source_location
        next unless in_buffer.call(loc)
        node.add_role("srcline-#{loc.lineno}")
      end
      document.find_by(context: :table).each do |table|
        rows = [:head, :foot, :body].flat_map { |section| table.rows[section] }
        lines = lines_of.call(rows.map(&:first))
        table.add_role("srcrows-#{lines.join('_')}") if lines && !lines.empty?
      end
      document.find_by(context: :dlist).each do |list|
        lines = lines_of.call(list.items.map { |terms, _| terms.first })
        list.add_role("srcitems-#{lines.join('_')}") if lines && !lines.empty?
      end
      document
    end
  end
end
